"""Bounded, fail-closed development cache maintenance. Default is report only.

Only explicitly owned disposable roots and unreferenced build outputs are
eligible. Never sweep arbitrary user data; all output is stdout-only.
"""
import argparse
import contextlib
import hashlib
import json
import math
import os
import pathlib
import re
import shutil
import stat
import subprocess
import sys
import time
import zipfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
LOCK_NAMES = ('.cargo-lock', '.cargo-build-lock', '.cargo-artifact-lock')
ENTRY_SCHEMA = 'alpha.dev-cache-entry.v1'

class Unsafe(ValueError):
    pass


def consoleless_process_options():
    # Captured output does not suppress a new console when this worker has no
    # console to inherit. Every maintenance child must opt out independently.
    return {'creationflags': subprocess.CREATE_NO_WINDOW} if os.name == 'nt' else {}

def safe_path(root, relative):
    if not isinstance(relative, str) or '\\' in relative or ':' in relative or relative.startswith('/') or any(p in ('', '.', '..') for p in relative.split('/')):
        raise Unsafe('invalid relative path')
    result = root.joinpath(*relative.split('/'))
    for path in [root, *reversed(list(result.parents)[:len(result.parts)-len(root.parts)-1]), result]:
        if path.exists() or path.is_symlink():
            info = path.lstat()
            if stat.S_ISLNK(info.st_mode) or getattr(info, 'st_file_attributes', 0) & 1024:
                raise Unsafe('reparse point')
    if not result.resolve().is_relative_to(root.resolve()):
        raise Unsafe('outside workspace')
    return result

def measure(path):
    size = newest = count = 0
    digest = hashlib.sha256()
    stack = [path]
    while stack:
        item = stack.pop()
        info = item.lstat()
        if stat.S_ISLNK(info.st_mode) or getattr(info, 'st_file_attributes', 0) & 1024:
            raise Unsafe('reparse point')
        newest = max(newest, info.st_mtime)
        digest.update(f'{item.relative_to(path.parent)}:{info.st_ino}:{info.st_size}:{info.st_mtime_ns}\n'.encode())
        if stat.S_ISDIR(info.st_mode):
            with os.scandir(item) as entries:
                stack.extend(pathlib.Path(e.path) for e in sorted(entries, key=lambda e: e.name))
        elif stat.S_ISREG(info.st_mode):
            size += info.st_size; count += 1
        else:
            raise Unsafe('non-regular entry')
    return dict(bytes=size, newest=newest, files=count, fingerprint=digest.hexdigest())

class FileLock:
    """Nonblocking OS lock, also conflicts with Cargo's byte-zero Windows lock."""
    def __init__(self, path, create=False):
        self.path = path; self.create = create; self.file = None
    def __enter__(self):
        self.file = open(self.path, 'a+b' if self.create else 'r+b')
        try:
            if os.name == 'nt':
                import msvcrt
                self.file.seek(0); msvcrt.locking(self.file.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(self.file.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BaseException:
            self.file.close(); self.file = None; raise
        return self
    def __exit__(self, *args):
        if self.file:
            if os.name == 'nt':
                import msvcrt
                self.file.seek(0); msvcrt.locking(self.file.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                import fcntl
                fcntl.flock(self.file.fileno(), fcntl.LOCK_UN)
            self.file.close()

def process_snapshot():
    if os.name != 'nt':
        result = subprocess.run(['ps','-axo','pid=,ppid=,comm=,args='], capture_output=True, text=True, check=True, timeout=25)
        records = []
        for line in result.stdout.splitlines():
            parts = line.split(None, 3)
            if len(parts) == 4:
                records.append(dict(ProcessId=int(parts[0]), ParentProcessId=int(parts[1]), Name=parts[2], ExecutablePath=parts[2], CommandLine=parts[3]))
        return records
    command = "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine,@{Name='Started';Expression={if ($_.CreationDate) {([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds()/1000}}} | ConvertTo-Json -Compress"
    result = subprocess.run(['powershell.exe','-NoProfile','-NonInteractive','-Command',command],capture_output=True,timeout=25,**consoleless_process_options())
    if result.returncode:
        raise Unsafe('process inspection unavailable')
    records = json.loads(result.stdout.decode('utf-8-sig'))
    return records if isinstance(records, list) else [records]

def valid_entry(entry):
    if entry.get('schema') != ENTRY_SCHEMA or entry.get('state') not in ('active','completed','failed'):
        return False
    patterns = {'backup':r'\.alpha/dev-backups/[a-f0-9-]{36}', 'build':r'\.alpha/dev-builds/[a-f0-9-]{36}',
                'test-generated':r'\.alpha/test-runs/[a-f0-9-]{36}/generated',
                'google-runtime':r'\.alpha/agent-google-builds/[a-f0-9-]{36}',
                'ui-test':r'apps/desktop/build/(agent-page-render-[A-Za-z0-9]+|ui-motion-\d+)'}
    return (isinstance(entry.get('path'),str) and bool(re.fullmatch(patterns.get(entry.get('kind'), r'(?!)'), entry['path']))
            and isinstance(entry.get('pid'),int) and entry['pid']>0
            and all(isinstance(entry.get(k), (int,float)) and math.isfinite(entry[k]) and entry[k]>0
                    for k in ['created', *(['finished'] if entry['state']!='active' else [])]))

def inventory_size(path):
    # Do not traverse junctions. Count captured dependency trees as well.
    total = 0
    stack = [path]
    while stack:
        item = stack.pop()
        info = item.lstat()
        if stat.S_ISLNK(info.st_mode) or getattr(info, 'st_file_attributes', 0) & 1024:
            continue
        if stat.S_ISDIR(info.st_mode):
            with os.scandir(item) as entries:
                for entry in entries:
                    info = entry.stat(follow_symlinks=False)
                    if stat.S_ISLNK(info.st_mode) or getattr(info, 'st_file_attributes', 0) & 1024:
                        continue
                    if entry.is_dir(follow_symlinks=False): stack.append(pathlib.Path(entry.path))
                    else: total += info.st_size
        else: total += info.st_size
    return total


def protected_material_file(relative, name):
    suffix = pathlib.Path(name).suffix.lower()
    if suffix in ('.pem', '.key', '.license', '.pfx', '.p12', '.keystore'):
        return True
    if suffix == '.sealed':
        if (relative.startswith(('apps/desktop/release-lite/', 'build/'))
                and name.lower().endswith(('.exe.sealed', '.dll.sealed'))):
            return False
        return True
    return False


def overlaps(a, b):
    return a == b or a.startswith(b + '/') or b.startswith(a + '/')


def remove_contents_keep_locks(path):
    if path.is_file():
        if path.name not in LOCK_NAMES: path.unlink()
        return
    for child in path.iterdir():
        info = child.lstat()
        if stat.S_ISLNK(info.st_mode) or getattr(info, 'st_file_attributes', 0) & 1024:
            raise Unsafe('reparse point appeared during removal')
        remove_contents_keep_locks(child)
    if not any(path.iterdir()): path.rmdir()


def run(root, policy, *, apply=False, inspect=process_snapshot, now=None, automatic=False, retained=False):
    root = root.absolute()
    if policy.get('schema') != 'alpha.dev-cache-policy.v2' or not 0 < policy['targetBytes'] <= policy['limitBytes'] <= 10_000_000_000:
        raise Unsafe('invalid hard budget')
    report = dict(schema='alpha.dev-cache-report.v2', cacheBytes=0, limitBytes=policy['limitBytes'],
                  candidates=[], removed=[], skipped=[], deferred=False, roots={}, blockedDisposable=[])
    source_inventories = {}
    def versioned(relative, unknown=True):
        path = root/relative
        repository = path if path.is_dir() else path.parent
        while repository != root and not (repository/'.git').exists(): repository = repository.parent
        if repository not in source_inventories:
            try:
                output = subprocess.check_output(['git','ls-files','-z'],cwd=repository,stderr=subprocess.DEVNULL,**consoleless_process_options()).decode()
                source_inventories[repository] = set(output.split('\0'))-{''}
            except (OSError,subprocess.SubprocessError): source_inventories[repository] = None
        tracked = source_inventories[repository]
        if tracked is None: return unknown  # Unknown source is protected; unproven binary inputs still count.
        name = path.relative_to(repository).as_posix()
        return any(t == name or t.startswith(name+'/') for t in tracked)
    discovered = set(policy['cacheRoots'])
    transient_roots = set()
    for here, directories, _ in os.walk(root, followlinks=False):
        for name in list(directories):
            path = pathlib.Path(here)/name
            relative = path.relative_to(root).as_posix()
            if name in ('.git','node_modules') or any(relative == p or relative.startswith(p + '/') for p in policy.get('protectedRoots', [])) or getattr(path.lstat(), 'st_file_attributes', 0) & 1024 or path.is_symlink():
                directories.remove(name)
            elif name in ('__pycache__','.pytest_cache') and not versioned(relative):
                discovered.add(relative);transient_roots.add(relative);directories.remove(name)
            elif name in ('target','build','build-release','out','dist','.cache') and not versioned(relative):
                discovered.add(path.relative_to(root).as_posix());directories.remove(name)
    roots = []
    for relative in sorted(discovered, key=lambda s: (s.count('/'), s)):
        if not any(relative == r or relative.startswith(r + '/') for r in roots): roots.append(relative)
    artifacts = []
    for relative in policy.get('artifactRoots', []):
        start = safe_path(root, relative)
        if not start.is_dir(): continue
        for here, directories, files in os.walk(start, followlinks=False):
            parent = pathlib.Path(here)
            relative = parent.relative_to(root).as_posix()
            if any(relative == p or relative.startswith(p + '/') for p in roots + policy.get('protectedRoots', [])):
                directories[:] = []; continue
            directories[:] = [name for name in directories if name not in ('.git','node_modules') and not pathlib.Path(here,name).is_symlink() and not (getattr(pathlib.Path(here,name).lstat(),'st_file_attributes',0) & 1024)]
            for name in files:
                path = parent/name
                if path.is_symlink() or getattr(path.lstat(),'st_file_attributes',0) & 1024: continue
                compiled = path.suffix.lower() in policy.get('artifactSuffixes', [])
                if path.suffix.lower() == '.zip':
                    try:
                        with zipfile.ZipFile(path) as archive:
                            compiled = any(pathlib.Path(n).suffix.lower() in policy.get('artifactSuffixes', []) or n.endswith('/payload.enc') for n in archive.namelist())
                            if any(pathlib.Path(n).suffix.lower() in ('.key','.license','.sealed','.pfx','.p12') or 'private.pem' in n for n in archive.namelist()): compiled = False
                    except (OSError,zipfile.BadZipFile): pass
                if compiled and not versioned(path.relative_to(root).as_posix(),unknown=False): artifacts.append(path.relative_to(root).as_posix())
    def recount():
        sizes = {}
        for relative in roots:
            try:
                path = safe_path(root, relative)
                sizes[relative] = inventory_size(path) if path.exists() else 0
            except (OSError, ValueError) as error:
                report['skipped'].append(dict(path=relative, reason='size unavailable: ' + str(error)))
                report['deferred'] = True
        report['roots'] = sizes
        sizes['[alternate-artifacts]'] = sum(safe_path(root,p).stat().st_size for p in artifacts if safe_path(root,p).is_file())
        report['cacheBytes'] = sum(sizes.values())
    recount()
    try:
        processes = inspect()
        ancestors = {os.getpid()}
        while True:
            added = {p.get('ParentProcessId') for p in processes if p.get('ProcessId') in ancestors} - ancestors - {None, 0}
            if not added: break
            ancestors.update(added)
        others = [p for p in processes if p.get('ProcessId') not in ancestors]
        commands = '\n'.join((p.get('ExecutablePath') or '') + '\n' + (p.get('CommandLine') or '') for p in others).replace('\\', '/').lower()
        by_pid = {p['ProcessId']: p for p in processes}
        workspace = str(root).replace('\\','/').lower()
        def belongs_to_workspace(process):
            seen = set()
            while process and process['ProcessId'] not in seen:
                seen.add(process['ProcessId'])
                description = ((process.get('ExecutablePath') or '')+'\n'+(process.get('CommandLine') or '')).replace('\\','/').lower()
                if workspace in description: return True
                process = by_pid.get(process.get('ParentProcessId'))
            return False
        busy = any(belongs_to_workspace(p) and (
            re.fullmatch(r'(cargo|rustc|cl|link|cmake|ninja|msbuild|go|compile)(\.exe)?', pathlib.Path(p.get('Name') or '').name, re.I)
            or (re.fullmatch(r'(node|python[0-9.]*|pytest)(\.exe)?',pathlib.Path(p.get('Name') or '').name,re.I)
                and re.search(r'(^|\s)(--test|pytest|unittest)(\s|$)',p.get('CommandLine') or ''))
        ) for p in others)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        report['skipped'].append(dict(path='*', reason=str(error)))
        report['deferred'] = True
        processes = []; others = []; commands = ''; busy = True
    report['activeWork'] = busy and not report['deferred']
    pins = set(policy.get('preserve', [])) | set(policy.get('protectedRoots', []))
    if any(belongs_to_workspace(p) and re.fullmatch(r'(alpha|electron|weflow-lite|weflow-lite-runtime-release)(\.exe)?',pathlib.Path(p.get('Name') or '').name,re.I) for p in others):
        pins.update(('.alpha/agent-session-builds','apps/desktop/out'))
    # Immutable images are pinned individually by their running process paths
    # and durable owner records below. A running Electron must not retain every
    # obsolete image ever built (including images from unrelated applications).
    runtime = safe_path(root, '.alpha/agent-session-runtime')
    if runtime.is_dir():
        for file in runtime.rglob('*.json'):
            safe_path(root, file.relative_to(root).as_posix())
            for image in re.findall(r'[a-f0-9]{64}', file.read_text(encoding='utf-8')):
                pins.update(f'.alpha/{kind}/{image}' for kind in ('agent-session-images','agent-session-electron-images','agent-google-native-images','agent-google-browser-images'))
    for kind in ('agent-google-native-images','agent-google-browser-images'):
        pointer = safe_path(root, f'.alpha/{kind}/current.json')
        if pointer.is_file() and pointer.stat().st_size <= 1024:
            try:
                image = json.loads(pointer.read_text(encoding='utf-8')).get('id')
                if isinstance(image,str) and re.fullmatch(r'[a-f0-9]{64}',image): pins.add(f'.alpha/{kind}/{image}')
            except (OSError,ValueError): pass
    cache = root/'alpha-wxproto/build/dev-mutation/CMakeCache.txt'
    if cache.is_file():
        pins.update(re.findall(r'\.alpha/dev-builds/[a-f0-9-]{36}', cache.read_text(encoding='utf-8').replace('\\','/')))
    records = []
    directory = safe_path(root, '.alpha/dev-cache/entries')
    if directory.is_dir():
        for file in directory.glob('*.json'):
            try:
                safe_path(root, file.relative_to(root).as_posix())
                if file.stat().st_size > 16384: raise Unsafe('oversized lease')
                entry = json.loads(file.read_text(encoding='utf-8'))
                if not valid_entry(entry) or file.name != hashlib.sha256(entry['path'].encode()).hexdigest()+'.json': raise Unsafe('invalid lease')
                owner = next((p for p in processes if p['ProcessId']==entry['pid']),None)
                owner_alive = owner is not None and (not owner.get('Started') or owner['Started']<=entry['created']+1)
                upper = entry.get('finished',time.time()) if entry['state']!='active' else time.time()
                if owner and owner.get('Started') and not owner_alive: upper=min(upper,owner['Started']-0.001)
                family = {entry['pid']}
                while True:
                    added = {p['ProcessId'] for p in processes if p.get('ParentProcessId') in family
                             and (p.get('ParentProcessId')!=entry['pid'] or not p.get('Started') or entry['created']-1<=p['Started']<=upper)} - family
                    if not added: break
                    family.update(added)
                live = {p['ProcessId'] for p in processes}
                active = (entry['state']=='active' and owner_alive) or bool((family-{entry['pid']}) & live)
                if active: pins.add(entry['path'])
                if active: report['activeWork'] = True
                records.append((file,entry,active))
            except (OSError,ValueError) as error: report['skipped'].append(dict(path='lease',reason=str(error)))
    selected = {}
    def propose(relative, disposable=False, lease=None):
        try:
            path = safe_path(root, relative)
            if not path.exists() or relative in selected: return
            if versioned(relative): raise Unsafe('tracked source')
            if any(overlaps(relative,pin) for pin in pins): return
            if str(path).replace('\\','/').lower() in commands: raise Unsafe('current process reference')
            if path.is_dir():
                for here, dirs, files in os.walk(path, followlinks=False):
                    if not disposable and ('.git' in dirs or '.git' in files): raise Unsafe('source repository is protected')
                    if not disposable and any(protected_material_file(relative, name) for name in files):
                        raise Unsafe('license or key material is protected')
                    dirs[:] = [name for name in dirs if not pathlib.Path(here,name).is_symlink() and not (getattr(pathlib.Path(here,name).lstat(),'st_file_attributes',0) & 1024)]
            elif protected_material_file(relative, path.name):
                raise Unsafe('license or key material is protected')
            info = measure(path)
            selected[relative] = dict(path=relative,disposable=disposable,lease=lease,**info)
        except (OSError,ValueError) as error:
            report['skipped'].append(dict(path=relative,reason=str(error)))
            if disposable: report['blockedDisposable'].append(relative)
    for relative in policy['disposableRoots']:
        path = safe_path(root,relative)
        if path.is_dir():
            for child in path.iterdir(): propose(child.relative_to(root).as_posix(),True)
    for relative in transient_roots | set(policy.get('disposableFiles', [])): propose(relative,True)
    for _,entry,active in records:
        if not active and entry['kind']=='ui-test': propose(entry['path'],True,entry)
    for relative in set(policy['buildRoots']) | (discovered - set(policy['cacheRoots']) - transient_roots):
        path = safe_path(root,relative)
        if path.is_dir():
            for child in path.iterdir():
                if child.name not in LOCK_NAMES: propose(child.relative_to(root).as_posix())
    for kind in ('agent-session-images','agent-session-electron-images','agent-google-native-images','agent-google-browser-images'):
        path = safe_path(root,'.alpha/'+kind)
        if path.is_dir():
            for child in path.iterdir():
                if child.is_dir(): propose(child.relative_to(root).as_posix(),child.name.startswith('.staging-'))
    for relative in artifacts:
        path = root/relative
        if path.suffix.lower() == '.log' and time.time()-path.stat().st_mtime < 300: continue
        propose(relative, path.suffix.lower() in ('.i64','.id0','.id1','.id2','.nam','.til','.log'))
    selected = {relative:entry for relative,entry in selected.items()
                if not any(relative.startswith(parent+'/') for parent in selected if parent != relative)}
    pressure = retained and report['cacheBytes'] > policy['limitBytes']
    ordered = sorted(selected.values(),key=lambda e:(not e['disposable'],e['newest'],-e['bytes']))
    for entry in ordered:
        if not entry['disposable'] and (not pressure or report['cacheBytes'] <= policy['targetBytes']): continue
        report['candidates'].append({k:v for k,v in entry.items() if k!='lease'})
        if not apply or report['deferred']: continue
        if report['activeWork']:
            report['skipped'].append(dict(path=entry['path'],reason='build/test process active'));continue
        try:
            path = safe_path(root,entry['path'])
            if entry['lease']:
                metadata = safe_path(root,'.alpha/dev-cache/entries/'+hashlib.sha256(entry['lease']['path'].encode()).hexdigest()+'.json')
                if json.loads(metadata.read_text(encoding='utf-8'))!=entry['lease']: raise Unsafe('lease changed after planning')
            locks = [p for p in path.rglob('*') if p.name in LOCK_NAMES and p.is_file()] if path.is_dir() else []
            for parent in path.parents:
                if parent == root: break
                locks.extend(parent/name for name in LOCK_NAMES if (parent/name).is_file())
            with contextlib.ExitStack() as stack:
                for lock in sorted(set(locks)):
                    safe_path(root,lock.relative_to(root).as_posix());stack.enter_context(FileLock(lock))
                current = measure(path)
                if current['fingerprint']!=entry['fingerprint']: raise Unsafe('changed after planning')
                if locks: remove_contents_keep_locks(path)
                elif path.is_dir(): shutil.rmtree(path)
                else: path.unlink()
            # Finished test fixtures own their lock files too. Once all locks
            # have been checked and released, remove the entire fixture skeleton.
            if entry['disposable'] and path.exists(): shutil.rmtree(path)
            remaining = inventory_size(path) if path.exists() else 0
            reclaimed = entry['bytes']-remaining
            report['cacheBytes']-=reclaimed
            report['removed'].append(dict(path=entry['path'],bytes=reclaimed))
        except (OSError,ValueError) as error: report['skipped'].append(dict(path=entry['path'],reason='busy or unsafe: '+str(error)))
    if apply:
        for file,entry,active in records:
            if not active and not safe_path(root,entry['path']).exists(): file.unlink(missing_ok=True)
        recount()
    report['overBudget'] = report['cacheBytes']>policy['limitBytes']
    report['reclaimedBytes'] = sum(e['bytes'] for e in report['removed'])
    report['pendingDisposable'] = report['blockedDisposable'] + [e['path'] for e in selected.values() if e['disposable'] and (root/e['path']).exists()]
    return report


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply',action='store_true');parser.add_argument('--auto',action='store_true')
    parser.add_argument('--retained',action='store_true',help='Gate retained residue only after the outermost task has ended')
    args=parser.parse_args()
    policy=json.loads((ROOT/'tools/dev-cache-policy.json').read_text(encoding='utf-8'))
    try:
        if args.apply:
            directory=safe_path(ROOT,'.alpha/dev-cache');directory.mkdir(parents=True,exist_ok=True)
            with FileLock(directory/'maintenance.lock',create=True):
                result=run(ROOT,policy,apply=True,automatic=args.auto,retained=args.retained)
        else: result=run(ROOT,policy,retained=args.retained)
        summary = {k: result[k] for k in ('cacheBytes','limitBytes','overBudget','reclaimedBytes','deferred','activeWork')}
        summary['residualGate'] = 'not-requested' if not args.retained else 'pending-active-task' if result['activeWork'] else 'checked'
        summary.update(removedEntries=len(result['removed']), pendingDisposable=len(result['pendingDisposable']), skipped=len(result['skipped']))
        if result['overBudget'] or result['deferred'] or result['pendingDisposable']:
            summary.update(blocked=result['skipped'][:5],pendingPaths=result['pendingDisposable'][:5])
        print(json.dumps(summary,ensure_ascii=True))
        return int(result['deferred'] or (not result['activeWork'] and ((args.retained and result['overBudget']) or (args.apply and bool(result['pendingDisposable'])))))
    except (OSError,ValueError,subprocess.SubprocessError) as error:
        print(json.dumps(dict(error=str(error),clean=False)));return 1

if __name__=='__main__':sys.exit(main())
