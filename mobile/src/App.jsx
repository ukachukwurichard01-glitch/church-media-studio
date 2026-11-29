import React, { useEffect, useRef, useState } from "react";

const STORE_URL = "cms-remote-url";
const STORE_TOKEN = "cms-remote-token";

export default function App() {
  const [baseUrl, setBaseUrl] = useState(() => localStorage.getItem(STORE_URL) || "");
  const [token, setToken] = useState(() => localStorage.getItem(STORE_TOKEN) || "");
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState("");
  const [state, setState] = useState(null);
  const [slideText, setSlideText] = useState("");
  const [reference, setReference] = useState("MOBILE REMOTE");
  const [page, setPage] = useState("Dashboard");
  const timer = useRef(null);

  const cleanUrl = (value) => value.trim().replace(/\/+$/, "");

  async function api(path, options = {}) {
    const response = await fetch(cleanUrl(baseUrl) + path, {
      ...options,
      headers: {
        Authorization: "Bearer " + token.trim(),
        "Content-Type": "application/json",
        ...(options.headers || {})
      }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Laptop connection failed (" + response.status + ").");
    return data;
  }

  async function connect() {
    setConnecting(true);
    setError("");
    try {
      if (!/^https?:\/\//i.test(baseUrl.trim())) throw new Error("Enter the complete laptop address, starting with http://");
      if (token.trim().length < 32) throw new Error("The pairing token does not look complete. Copy the full token from the laptop.");
      const result = await api("/api/state");
      localStorage.setItem(STORE_URL, cleanUrl(baseUrl));
      localStorage.setItem(STORE_TOKEN, token.trim());
      setState(result.state || null);
      setConnected(true);
      if (timer.current) clearInterval(timer.current);
      timer.current = setInterval(async () => {
        try {
          const next = await api("/api/state");
          setState(next.state || null);
          setConnected(true);
        } catch (e) {
          setConnected(false);
          setError(e.message || "Connection lost. Check that the laptop server is still running.");
        }
      }, 1800);
    } catch (e) {
      setConnected(false);
      setError(e.message || "Could not connect.");
    } finally {
      setConnecting(false);
    }
  }

  function disconnect() {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    setConnected(false);
    setState(null);
    localStorage.removeItem(STORE_TOKEN);
    setToken("");
  }

  async function command(payload) {
    try {
      await api("/api/command", { method: "POST", body: JSON.stringify(payload) });
      setError("");
      const next = await api("/api/state");
      setState(next.state || null);
    } catch (e) {
      setError(e.message || "Command could not be sent.");
      setConnected(false);
    }
  }

  useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);

  const live = state?.live;
  const countdown = state?.countdown;

  return <main className="app-shell">
    <header className="topbar">
      <div className="brand-mark">CMS</div>
      <div><div className="eyebrow">WIRELESS COMPANION</div><h1>Church Media Studio</h1></div>
      <span className={"status-dot " + (connected ? "online" : "")}></span>
    </header>

    {!connected ? <section className="connect-card">
      <div className="section-kicker">CONNECT TO YOUR STUDIO</div>
      <h2>Control the laptop from anywhere.</h2>
      <p className="muted">Use the laptop's local address on the same Wi-Fi, or its Tailscale address when the phone and laptop are on different networks.</p>
      <label>Laptop address</label>
      <input value={baseUrl} onChange={e=>setBaseUrl(e.target.value)} placeholder="http://100.x.x.x:47831" autoCapitalize="none" />
      <label>Temporary pairing token</label>
      <textarea value={token} onChange={e=>setToken(e.target.value)} placeholder="Paste the token shown in Mobile Remote on your laptop" rows="3" autoCapitalize="none" />
      {error && <div className="error">{error}</div>}
      <button className="gold-button full" onClick={connect} disabled={connecting}>{connecting ? "Connecting…" : "Connect to laptop"}</button>
      <div className="security-note">Your token is stored only on this device. Stop Remote Server on the laptop to revoke access.</div>
    </section> : <>
      <section className="connection-strip">
        <div><span className="live-pulse"></span><strong>CONNECTED TO LAPTOP</strong><small>{baseUrl}</small></div>
        <button className="outline-button" onClick={disconnect}>Disconnect</button>
      </section>
      <section className="program-card">
        <div className="section-kicker">LAPTOP PROGRAM STATUS</div>
        {live ? <><div className="live-label">● ON AIR</div><h2>{live.reference || "LIVE SLIDE"}</h2><p>{live.text}</p><small>{live.kind || "Presentation"}</small></> : <><div className="standby">STANDBY</div><h2>No slide is currently live</h2><p className="muted">Choose a control below to send content to the laptop.</p></>}
      </section>
      <section className="control-section">
        <div className="section-heading"><div><div className="section-kicker">LIVE CONTROLS</div><h2>Program</h2></div><button className="danger-button" onClick={()=>command({type:"clear_live"})}>Clear live</button></div>
        <label>Slide text</label>
        <textarea rows="4" value={slideText} onChange={e=>setSlideText(e.target.value)} placeholder="Type a Bible verse, announcement or message…" />
        <label>Reference / title</label>
        <input value={reference} onChange={e=>setReference(e.target.value)} placeholder="e.g. John 3:16" />
        <button className="gold-button full" disabled={!slideText.trim()} onClick={()=>command({type:"send_live",text:slideText,reference})}>SEND TO PROGRAM</button>
      </section>
      <section className="control-section">
        <div className="section-kicker">WORKSPACE NAVIGATION</div>
        <div className="nav-grid">
          {["Dashboard","Bible","Hymns","Songs","Presentations","Countdown"].map(item=><button key={item} className={page===item?"nav-tile selected":"nav-tile"} onClick={()=>{setPage(item);command({type:"navigate",page:item});}}>{item}</button>)}
        </div>
      </section>
      <section className="control-section">
        <div className="section-heading"><div><div className="section-kicker">SERVICE TIMER</div><h2>Countdown</h2></div><div className="timer-readout">{String(countdown?.minutes ?? 0).padStart(2,"0")}:{String(countdown?.seconds ?? 0).padStart(2,"0")}</div></div>
        <div className="button-row">
          <button className="gold-button" onClick={()=>command({type:"countdown_start"})}>Start / Resume</button>
          <button className="outline-button" onClick={()=>command({type:"countdown_pause"})}>Pause</button>
          <button className="outline-button" onClick={()=>command({type:"countdown_reset"})}>Reset</button>
        </div>
      </section>
      {error && <div className="error">{error}</div>}
    </>}
    <footer>MADE BY UKACHUKWU RICHARD AND JAMES GODSWILL</footer>
  </main>;
}