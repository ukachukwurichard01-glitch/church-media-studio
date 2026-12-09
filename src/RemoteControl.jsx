import React,{useEffect,useState} from "react";
export default function RemoteControl(){
 const [session,setSession]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 useEffect(()=>{window.churchStudio?.getRemoteStatus?.().then(r=>{if(r?.active&&r.session)setSession(r.session);}).catch(()=>{});},[]);
 async function start(){setBusy(true);setError("");try{const r=await window.churchStudio?.startRemote?.();if(!r?.ok)throw new Error(r?.error||"Could not start phone remote.");setSession({url:r.url,qrDataUrl:r.qrDataUrl,ip:r.ip,port:r.port});}catch(e){setError(e?.message||"Could not start phone remote.");}finally{setBusy(false);}}
 async function stop(){setBusy(true);try{await window.churchStudio?.stopRemote?.();setSession(null);}catch(e){setError(e?.message||"Could not stop remote.");}finally{setBusy(false);}}
 return <section className="content-panel remote-panel">
  <div className="panel-heading"><div><h2>Phone Remote Control</h2><p>Pair a phone with PRIMORA over your local Wi-Fi. No cloud account or subscription is needed.</p></div><span className="small-label">LOCAL NETWORK</span></div>
  <div className="remote-hero"><div><span className="remote-symbol">▦</span><h3>Control your service from your phone</h3><p>Open workspaces, change the live Bible verse or song section, show the welcome slide, and control blackout and restore.</p><div className="remote-buttons">{!session?<button className="primary-btn" disabled={busy} onClick={start}>Generate connection QR code</button>:<button className="secondary-btn" disabled={busy} onClick={stop}>Stop remote session</button>}</div></div>
   {session?<div className="remote-qr"><img src={session.qrDataUrl} alt="PRIMORA phone remote QR code"/><strong>Scan with your phone camera</strong><small>{session.ip}:{session.port}</small></div>:<div className="remote-qr remote-qr-empty"><span>▦</span><strong>QR code appears here</strong><small>Start a session to pair your phone</small></div>}
  </div>
  {error&&<div className="error-box">{error}</div>}
  {session&&<div className="remote-address"><strong>Connection address</strong><code>{session.url}</code><p>Open this address on your phone if scanning the QR code is unavailable.</p></div>}
  <div className="settings-section"><h3>How to connect</h3><ol className="ndi-steps"><li>Connect the PRIMORA computer and your phone to the <strong>same Wi-Fi network</strong>.</li><li>Generate a QR code and scan it with your phone camera.</li><li>Open the link to display the PRIMORA remote controls.</li><li>Keep PRIMORA running and the remote session active.</li></ol></div>
  <div className="settings-section"><h3>Phone camera support · DroidCam-style</h3><p className="remote-camera-copy">Install the DroidCam phone app and its Windows client/driver, connect both devices using the same Wi-Fi or USB, then start the Windows client. In PRIMORA, open <strong>Live Composition</strong>, refresh the camera list and select the DroidCam virtual camera. It can then be used in the live preacher composition and NDI output.</p><p className="hint">The DroidCam app and Windows driver are provided by their publisher; PRIMORA does not install or redistribute them.</p></div>
  <p className="notice">Security: the QR link contains a private random session token. Share it only with trusted people. Use a trusted private network, not public Wi-Fi. Stopping the session invalidates the link.</p>
 </section>;
}
