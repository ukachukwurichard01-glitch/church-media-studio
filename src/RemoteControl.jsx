import React,{useEffect,useState} from "react";
export default function RemoteControl(){
 const [session,setSession]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const [gateway,setGateway]=useState(""),[worldwide,setWorldwide]=useState(null),[worldStatus,setWorldStatus]=useState("Not connected");
 const [account,setAccount]=useState(null),[accountId,setAccountId]=useState(""),[recoveryKey,setRecoveryKey]=useState("");
 const [newRecoveryKey,setNewRecoveryKey]=useState(""),[accountDevices,setAccountDevices]=useState([]),[accountBusy,setAccountBusy]=useState(false);
 useEffect(()=>{
  window.churchStudio?.getRemoteStatus?.().then(r=>{if(r?.active&&r.session)setSession(r.session);}).catch(()=>{});
  window.churchStudio?.getWorldwideRemoteStatus?.().then(r=>{if(r?.gateway)setGateway(r.gateway);if(r?.active)setWorldStatus("Connected");}).catch(()=>{});
  window.churchStudio?.getConnectAccountStatus?.().then(r=>{if(r?.signedIn){setAccount(r);setAccountId(r.accountId);window.churchStudio?.getConnectAccountDevices?.().then(d=>{if(d?.ok)setAccountDevices(d.devices||[]);}).catch(()=>{});}}).catch(()=>{});
  const off=window.churchStudio?.onWorldwideRemoteStatus?.(m=>setWorldStatus(m?.text||m?.type||"Status updated"));
  return ()=>off?.();
 },[]);
 async function start(){setBusy(true);setError("");try{const r=await window.churchStudio?.startRemote?.();if(!r?.ok)throw new Error(r?.error||"Could not start phone remote.");setSession({url:r.url,qrDataUrl:r.qrDataUrl,ip:r.ip,port:r.port});}catch(e){setError(e?.message||"Could not start phone remote.");}finally{setBusy(false);}}
 async function stop(){setBusy(true);try{await window.churchStudio?.stopRemote?.();setSession(null);}catch(e){setError(e?.message||"Could not stop remote.");}finally{setBusy(false);}}
 async function startWorldwide(){setBusy(true);setError("");try{const r=await window.churchStudio?.startWorldwideRemote?.({gateway});if(!r?.ok)throw new Error(r?.error||"Could not start worldwide remote.");setWorldwide(r);setWorldStatus("Connecting to worldwide gateway…");}catch(e){setError(e?.message||"Could not start worldwide remote.");}finally{setBusy(false);}}
 async function stopWorldwide(){setBusy(true);try{await window.churchStudio?.stopWorldwideRemote?.();setWorldwide(null);setWorldStatus("Disconnected");}catch(e){setError(e?.message||"Could not stop worldwide remote.");}finally{setBusy(false);}}
 async function createAccount(){setAccountBusy(true);setError("");setNewRecoveryKey("");try{const r=await window.churchStudio?.createConnectAccount?.({gateway});if(!r?.ok)throw new Error(r?.error||"Could not create account.");setAccount({signedIn:true,accountId:r.accountId,gateway});setAccountId(r.accountId);setNewRecoveryKey(r.recoveryKey);setRecoveryKey("");}catch(e){setError(e?.message||"Could not create account.");}finally{setAccountBusy(false);}}
 async function signInAccount(){setAccountBusy(true);setError("");try{const r=await window.churchStudio?.signInConnectAccount?.({gateway,accountId,recoveryKey});if(!r?.ok)throw new Error(r?.error||"Could not sign in.");setAccount({signedIn:true,accountId,gateway});setNewRecoveryKey("");await refreshAccountDevices();}catch(e){setError(e?.message||"Could not sign in.");}finally{setAccountBusy(false);}}
 async function refreshAccountDevices(){const r=await window.churchStudio?.getConnectAccountDevices?.();if(!r?.ok)throw new Error(r?.error||"Could not load computers.");setAccountDevices(r.devices||[]);}
 async function linkThisComputer(){setAccountBusy(true);setError("");try{const r=await window.churchStudio?.linkConnectAccountDevice?.({name:worldwide?.deviceName});if(!r?.ok)throw new Error(r?.error||"Could not link computer.");setAccountDevices(r.devices||[]);}catch(e){setError(e?.message||"Could not link computer.");}finally{setAccountBusy(false);}}
 return <section className="content-panel remote-panel">
  <div className="panel-heading"><div><h2>Phone Remote Control</h2><p>Connect phones locally or over the internet. Worldwide mode does not require Tailscale on the phone.</p></div><span className="small-label">LOCAL + WORLDWIDE</span></div>
  <div className="settings-section">
   <h3>1. Local Wi-Fi connection</h3><p className="remote-camera-copy">Use this mode when the phone and PRIMORA computer are on the same reachable Wi-Fi network.</p>
   <div className="remote-hero"><div><span className="remote-symbol">▦</span><h3>Local phone remote</h3><p>Open workspaces, change the live Bible verse or song section, show the welcome slide, and control blackout and restore.</p><div className="remote-buttons">{!session?<button className="primary-btn" disabled={busy} onClick={start}>Generate local QR code</button>:<button className="secondary-btn" disabled={busy} onClick={stop}>Stop local session</button>}</div></div>
    {session?<div className="remote-qr"><img src={session.qrDataUrl} alt="PRIMORA local remote QR code"/><strong>Scan with your phone camera</strong><small>{session.ip}:{session.port}</small></div>:<div className="remote-qr remote-qr-empty"><span>▦</span><strong>Local QR code appears here</strong><small>Start a local session to pair</small></div>}
   </div>
   {session&&<div className="remote-address"><strong>Local connection address</strong><code>{session.url}</code><p>Both devices must be on the same reachable private network.</p></div>}
  </div>
  <div className="settings-section worldwide-remote-section">
   <h3>2. Worldwide internet connection</h3>
   <p className="remote-camera-copy">For example, connect to this computer from another country. The Windows computer makes an outbound encrypted WebSocket connection; no inbound router port or phone VPN is required.</p>
   <label className="remote-field-label" htmlFor="primora-worldwide-gateway">PRIMORA gateway HTTPS address</label>
   <input id="primora-worldwide-gateway" className="remote-gateway-input" type="url" value={gateway} onChange={e=>setGateway(e.target.value)} placeholder="https://your-worker.your-account.workers.dev"/>
   <div className="remote-buttons">{!worldwide?<button className="primary-btn" disabled={busy||!gateway.trim()} onClick={startWorldwide}>Register computer & generate pairing QR</button>:<button className="secondary-btn" disabled={busy} onClick={stopWorldwide}>Disconnect worldwide remote</button>}</div>
   <p className="hint">Gateway must first be deployed using the source in remote-gateway. The gateway URL is not preconfigured in this development branch.</p>
   <div className="remote-world-status"><strong>Connection status:</strong> {worldStatus}</div>
   {worldwide&&<div className="remote-hero"><div><span className="remote-symbol">◎</span><h3>{worldwide.deviceName||"This PRIMORA computer"}</h3><p>Share this QR code or address with the phone being paired. The six-digit code expires in five minutes and can only be used once.</p><div className="remote-address"><strong>Unique computer ID</strong><code>{worldwide.deviceId}</code><strong>One-time pairing code</strong><code className="remote-pair-code">{worldwide.code}</code><strong>Worldwide connection address</strong><code>{worldwide.address}</code></div></div><div className="remote-qr"><img src={worldwide.qrDataUrl} alt="PRIMORA worldwide pairing QR code"/><strong>Scan from PRIMORA Mobile</strong><small>One-time pairing · 5 minutes</small></div></div>}
  </div>
  <div className="settings-section">
   <h3>3. PRIMORA account</h3>
   <p className="remote-camera-copy">Create one account with a recovery key, then use the same Account ID and Recovery Key on your phone. The account key is not an email or phone-number login.</p>
   {!account?.signedIn?<div className="remote-account-form">
    <label className="remote-field-label" htmlFor="primora-account-id">Account ID (for existing account)</label>
    <input id="primora-account-id" className="remote-gateway-input" value={accountId} onChange={e=>setAccountId(e.target.value)} placeholder="Paste your PRIMORA Account ID"/>
    <label className="remote-field-label" htmlFor="primora-recovery-key">Recovery Key</label>
    <input id="primora-recovery-key" className="remote-gateway-input" type="password" value={recoveryKey} onChange={e=>setRecoveryKey(e.target.value)} placeholder="Enter your 64-character recovery key"/>
    <div className="remote-buttons"><button className="primary-btn" disabled={accountBusy||!gateway.trim()} onClick={createAccount}>Create PRIMORA account</button><button className="secondary-btn" disabled={accountBusy||!gateway.trim()||!accountId.trim()||!recoveryKey.trim()} onClick={signInAccount}>Sign in</button></div>
   </div>:<div className="remote-account-summary"><strong>Signed in</strong><p>Account ID: <code>{account.accountId}</code></p><p>Gateway: <code>{account.gateway}</code></p><button className="secondary-btn" disabled={accountBusy||!worldwide} onClick={linkThisComputer}>Add this registered computer to my account</button><button className="secondary-btn" disabled={accountBusy} onClick={()=>refreshAccountDevices().catch(e=>setError(e.message))}>Refresh my computers</button><ul>{accountDevices.map(d=><li key={d.deviceId}><strong>{d.name}</strong> <code>{d.deviceId}</code></li>)}</ul></div>}
   {newRecoveryKey&&<div className="remote-address"><strong>Save this Recovery Key now — it is shown only once.</strong><code>{newRecoveryKey}</code><p>Keep it somewhere private and secure. Anyone with both the Account ID and Recovery Key can sign in. Do not share it or put it in a QR code.</p></div>}
   <p className="hint">Account sign-in is an early backend integration. Computer enrollment is still a separate manual step, and the Android companion is not yet implemented.</p>
  </div>
  {error&&<div className="error-box">{error}</div>}
  <div className="settings-section"><h3>Phone camera support · DroidCam-style</h3><p className="remote-camera-copy">Install the DroidCam phone app and its Windows client/driver, connect both devices using the same Wi-Fi or USB, then start the Windows client. In PRIMORA, open <strong>Live Composition</strong>, refresh the camera list and select the DroidCam virtual camera. It can then be used in the live preacher composition and NDI output.</p><p className="hint">The DroidCam app and Windows driver are provided by their publisher; PRIMORA does not install or redistribute them.</p></div>
  <p className="notice">Security: local QR links contain a private session token. Worldwide pairing codes are single-use and expire after five minutes. Only pair phones you trust. The worldwide gateway must be deployed and security-reviewed before production use.</p>
 </section>;
}
