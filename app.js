(() => {
  const $ = id => document.getElementById(id);
  const state = { ticks:[], ws:null, account:null, accounts:[] };
  const show = (message, bad=false) => { const n=$("notice"); if(!n)return; n.textContent=message; n.classList.remove("hidden"); n.style.borderColor=bad?"#a64b58":""; };
  const hideNotice = () => $("notice")?.classList.add("hidden");
  const digitOf = quote => {
    const s=String(quote);
    const decimals=(s.split(".")[1]||"");
    return Number((decimals.slice(-1) || s.slice(-1)));
  };
  function render() {
    const ticks=state.ticks, n=ticks.length, counts=Array(10).fill(0);
    ticks.forEach(t=>counts[t.digit]++);
    const total=counts.reduce((a,b)=>a+b,0), even=counts.filter((_,i)=>i%2===0).reduce((a,b)=>a+b,0), odd=total-even;
    if($("lastQuote")) $("lastQuote").textContent=n?ticks[n-1].quote:"—";
    if($("lastDigit")) $("lastDigit").textContent=n?ticks[n-1].digit:"—";
    if($("lastTickTime")) $("lastTickTime").textContent=n?new Date(ticks[n-1].epoch*1000).toLocaleTimeString():"Waiting for ticks";
    if($("tickCount")) $("tickCount").textContent=n;
    if($("evenOdd")) $("evenOdd").textContent=`${even} / ${odd}`;
    if($("evenPct")) $("evenPct").textContent=total?Math.round(even/total*100)+"%":"0%";
    if($("oddPct")) $("oddPct").textContent=total?Math.round(odd/total*100)+"%":"0%";
    if($("evenBar")) $("evenBar").style.width=total?even/total*100+"%":"0%";
    if($("oddBar")) $("oddBar").style.width=total?odd/total*100+"%":"0%";
    if($("windowTag")) $("windowTag").textContent=`Last ${$("windowSize")?.value||50} ticks`;
    if($("digitGrid")) $("digitGrid").innerHTML=counts.map((c,d)=>`<div class="digit-cell"><div class="n">${d}</div><div class="pct">${total?(c/total*100).toFixed(1):"0.0"}%</div><div class="count">${c}</div></div>`).join("");
    if($("eoHistory")) $("eoHistory").innerHTML=ticks.slice().reverse().slice(0,50).map(t=>`<span class="eo-chip ${t.digit%2?"odd":""}">${t.digit} · ${t.digit%2?"O":"E"}</span>`).join("")||'<span class="muted-text">No ticks yet</span>';
    if($("tickTape")) $("tickTape").innerHTML=ticks.slice().reverse().slice(0,35).map(t=>`<div class="tick-item"><b>${t.quote}</b><em>${t.digit}</em><small>${new Date(t.epoch*1000).toLocaleTimeString()}</small></div>`).join("")||'<span class="muted-text">Waiting for live market data…</span>';
  }
  function connectFeed() {
    if(state.ws) state.ws.close();
    const symbol=$("marketSelect")?.value||"1HZ100V";
    const ws=new WebSocket("wss://api.derivws.com/trading/v1/options/ws/public");
    state.ws=ws;
    ws.onopen=()=>{ ws.send(JSON.stringify({ticks:symbol,subscribe:1})); $("feedStatus").textContent="CONNECTED"; $("connectionPill")?.classList.add("ok"); };
    ws.onmessage=ev=>{
      const m=JSON.parse(ev.data);
      if(m.error){show(m.error.message,true);return;}
      if(m.msg_type==="tick"&&m.tick){
        const t=m.tick; state.ticks.push({quote:t.quote,digit:digitOf(t.quote),epoch:t.epoch});
        const max=Number($("windowSize")?.value||50); if(state.ticks.length>max)state.ticks=state.ticks.slice(-max);
        render();
      }
    };
    ws.onerror=()=>{ $("feedStatus").textContent="FEED ERROR"; };
    ws.onclose=()=>{ $("feedStatus").textContent="DISCONNECTED"; };
  }
  async function loadSession() {
    try {
      const s=await fetch("/api/session").then(r=>r.json());
      if(s.connected){ $("loginBtn")?.classList.add("hidden"); $("logoutBtn")?.classList.remove("hidden"); $("accountConnect")?.classList.add("hidden"); $("accountControls")?.classList.remove("hidden"); $("tradeModeTag").textContent="OAUTH CONNECTED"; $("accountLabel").textContent="Select a trading account"; $("balanceLabel").textContent="Deriv authorised · account not selected"; await loadAccounts(); } else { $("loginBtn")?.classList.remove("hidden"); $("logoutBtn")?.classList.add("hidden"); $("accountConnect")?.classList.remove("hidden"); $("accountControls")?.classList.add("hidden"); $("tradeModeTag").textContent="NOT CONNECTED"; $("accountLabel").textContent="Not connected"; $("balanceLabel").textContent="Connect Deriv to load accounts"; }
    } catch {}
  }
  async function loadAccounts() {
    try {
      const r=await fetch("/api/accounts"), data=await r.json();
      if(!r.ok) throw new Error(data.error||"Unable to load accounts");
      // Deriv's Options API may return the account list directly in data.data
      // or nested under an accounts property. Normalize both response shapes.
      const payload=data?.data ?? data;
      state.accounts = Array.isArray(payload) ? payload
        : Array.isArray(payload?.accounts) ? payload.accounts
        : Array.isArray(data?.accounts) ? data.accounts
        : [];
      const select=$("accountSelect");
      select.innerHTML=state.accounts.map(a=>`<option value="${a.account_id||a.id}">${a.account_id||a.id} · ${a.account_type||a.type||"Account"} · ${a.currency||""}</option>`).join("");
      if(!state.accounts.length){ $("accountLabel").textContent="Authorised · no account selected"; $("balanceLabel").textContent="Deriv login succeeded, but no Options account was returned"; $("tradeModeTag").textContent="ACCOUNT NOT SELECTED"; show("Deriv login is successful, but the API returned no Options trading accounts. This is not a dashboard login failure; the account list from Deriv is empty.",true); } else { $("accountLabel").textContent="Choose an account below"; $("balanceLabel").textContent=`${state.accounts.length} Deriv account(s) available`; $("tradeModeTag").textContent="SELECT ACCOUNT"; }
    } catch(e){show(e.message,true);}
  }
  async function chooseAccount() {
    const id=$("accountSelect")?.value; if(!id)return show("Choose an account first.",true);
    try {
      const r=await fetch("/api/account/otp",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({accountId:id})});
      const data=await r.json(); if(!r.ok)throw new Error(data.error||"Account connection failed");
      const url=data.data?.url||data.url;
      if(!url)throw new Error("Deriv did not return a WebSocket URL.");
      state.account={id,url};
      $("accountNote").textContent="Account authorised. Trading controls remain locked until the strategy execution module is fully validated.";
      $("accountLabel").textContent=id;
      $("balanceLabel").textContent="Trading account authorised · balance updates pending";
      $("tradeModeTag").textContent="ACCOUNT AUTHORISED";
      show("Deriv account authorised. Live order execution is intentionally locked until the strategy engine has been validated on demo.");
      $("startBot").disabled=true;
    } catch(e){show(e.message,true);}
  }
  $("loginBtn")?.addEventListener("click",()=>location.href="/oauth/login");
  $("loginBtn2")?.addEventListener("click",()=>location.href="/oauth/login");
  $("selectAccountBtn")?.addEventListener("click",chooseAccount);
  $("refreshBtn")?.addEventListener("click",()=>{hideNotice();connectFeed();});
  $("marketSelect")?.addEventListener("change",connectFeed);
  $("windowSize")?.addEventListener("change",()=>{const max=Number($("windowSize").value);state.ticks=state.ticks.slice(-max);render();});
  $("logoutBtn")?.addEventListener("click",async()=>{await fetch("/oauth/logout",{method:"POST"});location.reload();});
  $("startBot")?.addEventListener("click",()=>show("Trading is locked pending demo validation of the contract execution engine.",true));
  $("dockStart")?.addEventListener("click",()=>$("startBot")?.click());
  $("dockOpen")?.addEventListener("click",()=>$("botBody")?.scrollIntoView({behavior:"smooth"}));
  $("pauseBot")?.addEventListener("click",()=>show("No trades are running."));
  $("stopBot")?.addEventListener("click",()=>show("No trades are running."));
  $("dockPause")?.addEventListener("click",()=>$("pauseBot")?.click());
  $("dockStop")?.addEventListener("click",()=>$("stopBot")?.click());
  $("collapseBot")?.addEventListener("click",()=>$("botBody")?.classList.toggle("hidden-body"));
  $("botFile")?.addEventListener("change",e=>{
    const f=e.target.files?.[0];if(!f)return;
    const reader=new FileReader();reader.onload=()=>{$("botName").textContent=f.name;$("botType").textContent=f.type||"Local file";$("botPreview").textContent=String(reader.result).slice(0,12000);$("botDrop")?.classList.add("hidden");$("botLoaded")?.classList.remove("hidden");};reader.readAsText(f);
  });
  $("removeBot")?.addEventListener("click",()=>{$("botLoaded")?.classList.add("hidden");$("dropZone")?.classList.remove("hidden");});
  connectFeed();loadSession();
})();