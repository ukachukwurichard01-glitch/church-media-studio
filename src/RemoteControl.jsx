import React, { useEffect, useState } from "react";

export default function RemoteControl() {
  const [status, setStatus] = useState({ running: false, addresses: { tailscale: [], local: [] } });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function refresh() {
    try {
      const next = await window.churchStudio?.getRemoteControlStatus?.();
      if (next) setStatus(next);
    } catch (e) {
      setError(e?.message || "Could not read remote-control status.");
    }
  }

  useEffect(() => { refresh(); }, []);

  async function start() {
    setBusy(true);
    setError("");
    try {
      const next = await window.churchStudio?.startRemoteControl?.();
      if (!next?.running) throw new Error(next?.error || "The remote-control server did not start.");
      setStatus(next);
    } catch (e) {
      setError(e?.message || "Could not start remote control.");
    } finally {
      setBusy(false);
    }
  }

  async function stop() {
    setBusy(true);
    setError("");
    try {
      const next = await window.churchStudio?.stopRemoteControl?.();
      if (next) setStatus(next);
    } catch (e) {
      setError(e?.message || "Could not stop remote control.");
    } finally {
      setBusy(false);
    }
  }

  const copy = async (value) => {
    try { await navigator.clipboard.writeText(value); }
    catch { setError("Clipboard access was blocked. Select and copy the address manually."); }
  };

  return <section className="content-panel production-panel remote-control-panel">
    <div className="panel-heading">
      <div><h2>Mobile Remote Control</h2><p>Connect the Android companion to control Church Media Studio from another device.</p></div>
      <span className="small-label">SECURE DEVICE LINK</span>
    </div>
    <div className="ndi-source-card">
      <div className="ndi-source-icon">⌁</div>
      <div className="ndi-source-info"><strong>REMOTE CONTROL SERVER</strong><span>Port 47831 · Private network access</span><small>{status.running ? "Server is running" : "Server is stopped"}</small></div>
      <span className={"ndi-state " + (status.running ? "active" : "")}>{status.running ? "ONLINE" : "OFFLINE"}</span>
    </div>
    {error && <div className="error-box">{error}</div>}
    <div className="settings-section">
      <h3>1. Start the connection</h3>
      <p className="hint">Start this server when you want to control the laptop from your phone. Stop it when the remote session is finished.</p>
      <div className="ndi-actions">
        <button className="primary-btn" onClick={start} disabled={busy || status.running}>{busy ? "Please wait…" : "Start Remote Server"}</button>
        <button className="secondary-btn" onClick={stop} disabled={busy || !status.running}>Stop and revoke phone access</button>
      </div>
    </div>
    <div className="settings-section">
      <h3>2. Connect across different networks</h3>
      <p className="hint">Install Tailscale on the Windows laptop and Android phone. Sign in to the same private Tailscale network on both devices. Keep Tailscale connected on both.</p>
      {status.addresses?.tailscale?.length ? status.addresses.tailscale.map(address =>
        <div className="remote-address-row" key={address}><code>http://{address}:{status.port || 47831}</code><button className="secondary-btn" onClick={() => copy("http://" + address + ":" + (status.port || 47831))}>Copy</button></div>
      ) : <div className="notice">No Tailscale address detected yet. Install and connect Tailscale on this laptop, then select Refresh addresses.</div>}
      <div className="ndi-actions"><button className="secondary-btn" onClick={refresh}>Refresh addresses</button><a className="remote-help-link" href="https://tailscale.com/download" target="_blank" rel="noreferrer">Get Tailscale</a></div>
    </div>
    <div className="settings-section">
      <h3>3. Pairing token</h3>
      {status.running && status.token ? <><p className="hint">Keep this private. The phone companion will use it to authenticate commands. Stopping the server revokes this token.</p><div className="remote-token"><code>{status.token}</code><button className="secondary-btn" onClick={() => copy(status.token)}>Copy token</button></div></> : <p className="hint">Start the remote server to create a temporary pairing token.</p>}
    </div>
    <div className="settings-section">
      <h3>Local Wi-Fi connection</h3>
      <p className="hint">If both devices are on the same trusted Wi-Fi or hotspot, you can use one of these local addresses instead.</p>
      {status.addresses?.local?.length ? status.addresses.local.map(address =>
        <div className="remote-address-row" key={address}><code>http://{address}:{status.port || 47831}</code><button className="secondary-btn" onClick={() => copy("http://" + address + ":" + (status.port || 47831))}>Copy</button></div>
      ) : <p className="hint">No local network address detected.</p>}
    </div>
    <p className="notice">Remote access is protected by a random session token. Tailscale encrypts traffic between your devices. Do not share the token or use the local address on an untrusted public network. The mobile companion interface and QR scanner are the next build stage.</p>
  </section>;
}
