!include nsDialogs.nsh
!include FileFunc.nsh

; The uninstaller build never shows this page.
!ifndef BUILD_UNINSTALLER
Var WeFlowLiteCacheParent
Var WeFlowLiteCacheInput
!endif

; electron-builder includes this file before MUI2 and its StdUtils plugin, so the
; page functions are defined where the page is inserted, as its own instFilesPre is.
!macro customPageAfterChangeDir
  Page custom WeFlowLiteCachePage WeFlowLiteCacheLeave

  Function WeFlowLiteCachePage
    ${If} ${isUpdated}
      Abort
    ${EndIf}
    !insertmacro MUI_HEADER_TEXT "缓存位置" "选择聊天媒体和转写结果的存放位置"
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}
    ${NSD_CreateLabel} 0 0 100% 36u "留空将使用默认缓存目录。选择目录后，WeFlow-Lite 会在其中创建独立缓存文件夹。以后可在设置 → 存储空间中更改。"
    Pop $0
    ${NSD_CreateDirRequest} 0 45u 78% 13u "$WeFlowLiteCacheParent"
    Pop $WeFlowLiteCacheInput
    ${NSD_CreateBrowseButton} 80% 44u 20% 15u "浏览…"
    Pop $0
    ${NSD_OnClick} $0 WeFlowLiteCacheBrowse
    nsDialogs::Show
  FunctionEnd

  Function WeFlowLiteCacheBrowse
    nsDialogs::SelectFolderDialog "选择缓存存放位置" "$WeFlowLiteCacheParent"
    Pop $0
    ${If} $0 != error
      StrCpy $WeFlowLiteCacheParent $0
      ${NSD_SetText} $WeFlowLiteCacheInput $0
    ${EndIf}
  FunctionEnd

  Function WeFlowLiteCacheLeave
    ${NSD_GetText} $WeFlowLiteCacheInput $WeFlowLiteCacheParent
    ${If} $WeFlowLiteCacheParent != ""
      ${IfNot} ${FileExists} "$WeFlowLiteCacheParent\*.*"
        MessageBox MB_ICONEXCLAMATION "请选择已存在的目录。"
        Abort
      ${EndIf}
    ${EndIf}
  FunctionEnd
!macroend

!macro customInstall
  ; A first-launch hint only. Existing per-user settings always take priority.
  ${If} $WeFlowLiteCacheParent != ""
    FileOpen $0 "$INSTDIR\resources\cache-directory-selection.txt" w
    FileWriteUTF16LE $0 "$WeFlowLiteCacheParent"
    FileClose $0
  ${EndIf}
!macroend
