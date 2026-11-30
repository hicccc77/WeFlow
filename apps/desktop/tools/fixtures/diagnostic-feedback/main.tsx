import React,{useState} from 'react'
import {createRoot} from 'react-dom/client'
import {WorkspaceWorkflowFeedback} from '../../../src/renderer/src/components/workspace/WorkspaceWorkflowFeedback'
import {CdnFillProgress} from '../../../src/renderer/src/features/chat/components/CdnFillProgress'
import {SettingsNotice} from '../../../src/renderer/src/features/settings/ui/SettingsNotice'
import {DiagnosticFeedbackCenter} from '../../../src/renderer/src/components/DiagnosticFeedbackCenter'
import {ErrorLogExport} from '../../../src/renderer/src/components/ErrorLogExport'
import {MediaRenewalFixture} from './media-renewal-ui'
import type {WeFlowLiteCdnMediaFetchStatus} from '../../../src/shared/cdn-media-fetch'
import {ViewerStatus,ViewerToast} from '../../../src/renderer/src/features/image-viewer/ViewerOverlays'
import '../../../src/renderer/src/styles.css'
import '../../../src/renderer/src/features/chat/styles/cdn-fill.css'
import '../../../src/renderer/src/features/image-viewer/image-viewer.css'
const state=window as any
let viewerRoot:ReturnType<typeof createRoot>|undefined,viewerElement:HTMLDivElement|undefined
state.mountViewer=(feedback:any,loading:boolean)=>{
  if(!viewerRoot){viewerElement=document.createElement('div');viewerElement.id='viewer-fixture';viewerElement.style.position='relative';document.body.append(viewerElement);viewerRoot=createRoot(viewerElement)}
  viewerRoot.render(<><ViewerToast feedback={feedback}/><ViewerStatus loading={loading}><p>虚构图片读取状态</p></ViewerStatus></>)
}
state.unmountViewer=()=>{viewerRoot?.unmount();viewerElement?.remove();viewerRoot=undefined;viewerElement=undefined}
function Fixture(){
  const [previewError,setPreviewError]=useState('');state.setPreviewError=setPreviewError
  const [error,setError]=useState('ENGINE_REQUEST_TIMEOUT'),[shown,setShown]=useState(true);state.changeError=setError;state.showErrors=setShown
  const [cdn,setCdn]=useState<WeFlowLiteCdnMediaFetchStatus>({jobId:'fictional',state:'failed',found:540,completed:0,alreadyLocal:0,unavailable:0,failed:540,bytesDone:0,bytesTotal:0,errorCode:'NATIVE_CDN_MEDIA_FAILED',failures:[]});state.setCdnStatus=setCdn
  return <main style={{maxWidth:780,margin:'24px auto',padding:16,display:'grid',gap:20}}>
    {previewError&&<p id="preview-failure" role="alert">预览需要重新读取，请重试。<ErrorLogExport key={previewError} error={previewError==='LOCAL_NOTICE'?undefined:new Error(previewError)}/></p>}
    {shown&&<>
      <section id="moments"><h2>朋友圈</h2><WorkspaceWorkflowFeedback error={error}/></section>
      <section id="cdn"><CdnFillProgress running={false} status={cdn}/></section>
      <section id="settings"><SettingsNotice tone="danger" code="NATIVE_QUERY_SOURCE_UNAVAILABLE">暂时无法读取数据，请稍后重试。</SettingsNotice></section>
    </>}
    <SettingsNotice tone="success">设置已保存</SettingsNotice>
  </main>
}
createRoot(document.getElementById('root')!).render(<React.StrictMode>{location.hash==='#media-renewal'?<MediaRenewalFixture/>:<><Fixture/><DiagnosticFeedbackCenter/></>}</React.StrictMode>)
