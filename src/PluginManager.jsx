import React, { useCallback, useEffect, useState } from "react";

export default function PluginManager({ onRunAction }) {
  const [plugins,setPlugins]=useState([]),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[error,setError]=useState("");
  const refresh=useCallback(async()=>{
    try { const result=await window.churchStudio?.listPlugins?.(); if(!result?.ok) throw new Error(result?.error||"Could not read installed plugins."); setPlugins(result.plugins||[]); }
    catch(err){setError(err?.message||"Plugin manager is unavailable.");}
  },[]);
  useEffect(()=>{refresh();},[refresh]);
  async function install(){
    setBusy(true);setError("");setMessage("");
    try { const result=await window.churchStudio?.installPlugin?.(); if(result?.canceled)return; if(!result?.ok)throw new Error(result?.error||"Plugin installation failed."); setPlugins(result.plugins||[]);setMessage("Plugin installed. Review its quick actions and enable it when ready."); }
    catch(err){setError(err?.message||"Plugin installation failed.");} finally{setBusy(false);}
  }
  async function toggle(plugin,enabled){
    setBusy(true);setError("");setMessage("");
    try { const result=await window.churchStudio?.setPluginEnabled?.(plugin.manifest.id,enabled);if(!result?.ok)throw new Error(result?.error||"Could not update plugin state.");setPlugins(result.plugins||[]);}
    catch(err){setError(err?.message||"Could not update plugin state.");}finally{setBusy(false);}
  }
  async function remove(plugin){
    if(!window.confirm("Remove "+plugin.manifest.name+" from PRIMORA?"))return;
    setBusy(true);setError("");setMessage("");
    try {const result=await window.churchStudio?.removePlugin?.(plugin.manifest.id);if(!result?.ok)throw new Error(result?.error||"Could not remove plugin.");setPlugins(result.plugins||[]);setMessage(plugin.manifest.name+" was removed.");}
    catch(err){setError(err?.message||"Could not remove plugin.");}finally{setBusy(false);}
  }
  return <section className="content-panel plugin-manager">
    <div className="panel-heading"><div><h2>PRIMORA Plugin Centre</h2><p>Add optional tools and extensions without changing PRIMORA's core presentation engine.</p></div><span className="small-label">OFFLINE ZIP INSTALLER</span></div>
    <div className="plugin-hero"><div><span className="plugin-symbol">✣</span><h3>Extend your studio</h3><p>Install a plugin package from your computer. Installed plugins and their settings stay on this device.</p></div><button className="primary-btn" onClick={install} disabled={busy}>＋ Install plugin ZIP</button></div>
    {message&&<div className="plugin-message" role="status">{message}</div>}{error&&<div className="error-box" role="alert">{error}</div>}
    <div className="plugin-safety"><strong>Plugin safety</strong><span>PRIMORA accepts declarative plugin manifests only. Plugin JavaScript and executables are not loaded or run. Quick actions are restricted to approved PRIMORA pages.</span></div>
    <div className="plugin-list-heading"><div><h3>Installed plugins</h3><span>{plugins.length} installed</span></div><button className="secondary-btn" onClick={refresh} disabled={busy}>↻ Refresh</button></div>
    {plugins.length===0?<div className="empty-state plugin-empty"><div className="coming-icon">✣</div><h3>No plugins installed yet</h3><p>Install a compatible PRIMORA plugin ZIP to add optional quick actions to your studio.</p><small>Plugin packages must contain a manifest.json file at the ZIP root.</small></div>:
    <div className="plugin-grid">{plugins.map(plugin=><article className="plugin-card" key={plugin.manifest.id}>
      <div className="plugin-card-top"><span className="plugin-card-icon">✦</span><span className={plugin.enabled?"plugin-enabled":"plugin-disabled"}>{plugin.enabled?"ENABLED":"DISABLED"}</span></div>
      <h3>{plugin.manifest.name}</h3><p>{plugin.manifest.description}</p><div className="plugin-meta">v{plugin.manifest.version} · by {plugin.manifest.author}</div>
      {plugin.enabled&&plugin.manifest.quickActions?.length>0&&<div className="plugin-actions">{plugin.manifest.quickActions.map(action=><button key={action.id} className="secondary-btn" title={action.description} onClick={()=>onRunAction?.(action.action)}>{action.label} ↗</button>)}</div>}
      <div className="plugin-card-footer"><label className="plugin-toggle"><input type="checkbox" checked={plugin.enabled} disabled={busy} onChange={event=>toggle(plugin,event.target.checked)}/><span>{plugin.enabled?"Enabled":"Enable plugin"}</span></label><button className="text-danger" disabled={busy} onClick={()=>remove(plugin)}>Remove</button></div>
    </article>)}</div>}
    <p className="notice">Third-party publishing and a public catalogue will be added after package review and signing workflows are ready. Only install ZIP files from sources you trust.</p>
  </section>;
}
