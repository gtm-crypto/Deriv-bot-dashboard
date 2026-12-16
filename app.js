(() => {
  const $ = id => document.getElementById(id);
  const state = {
    ticks: [], publicWs: null, tradeWs: null, account: null, accounts: [],
    running: false, paused: false, stopped: true, recoveryPending: false,
    publicPingTimer: null, tradePingTimer: null,
    publicReconnectTimer: null, tradeReconnectTimer: null, publicReconnectAttempt: 0, tradeReconnectAttempt: 0, manualAccountClose: false,
    recoveryStake: 0, baseStake: 0.35, currentStake: 0.35, wins: 0,
    active: new Map(), requestMap: new Map(), req: 100, lastEntryEpoch: null,
    recoveryBatch: null, history: [], currency: "USD", socketReady: false, pendingOrder: false
  };
  const show = (message, bad) => {
    const n = $("notice"); if (!n) return;
    n.textContent = message; n.classList.remove("hidden");
    n.style.borderColor = bad ? "#a64b58" : "";
  };
  const hideNotice = () => $("notice")?.classList.add("hidden");
  const status = message => {
    if ($("botStatus")) $("botStatus").textContent = message;
    if ($("dockBotStatus")) $("dockBotStatus").textContent = message;
  };
  const money = n => Number(n || 0).toFixed(2);
  const digitOf = (quote,pipSize) => {
    const places=Number.isInteger(Number(pipSize))?Math.max(0,Math.min(10,Number(pipSize))):null;
    const s=places===null?String(quote):Number(quote).toFixed(places);
    const decimals=(s.split(".")[1]||"");
    return Number(decimals.slice(-1)||s.slice(-1));
  };
  const nextReq = () => ++state.req;
  function render() {
    const ticks = state.ticks, n = ticks.length, counts = Array(10).fill(0);
    ticks.forEach(t => counts[t.digit]++);
    const total = counts.reduce((a,b) => a+b,0);
    const even = counts.filter((_,i) => i%2===0).reduce((a,b)=>a+b,0), odd = total-even;
    if ($("lastQuote")) $("lastQuote").textContent = n ? ticks[n-1].quote : "—";
    if ($("lastDigit")) $("lastDigit").textContent = n ? ticks[n-1].digit : "—";
    if ($("lastTickTime")) $("lastTickTime").textContent = n ? new Date(ticks[n-1].epoch*1000).toLocaleTimeString() : "Waiting for ticks";
    if ($("tickCount")) $("tickCount").textContent = n;
    if ($("evenOdd")) $("evenOdd").textContent = even + " / " + odd;
    if ($("evenPct")) $("evenPct").textContent = total ? Math.round(even/total*100)+"%" : "0%";
    if ($("oddPct")) $("oddPct").textContent = total ? Math.round(odd/total*100)+"%" : "0%";
    if ($("evenBar")) $("evenBar").style.width = total ? even/total*100+"%" : "0%";
    if ($("oddBar")) $("oddBar").style.width = total ? odd/total*100+"%" : "0%";
    if ($("windowTag")) $("windowTag").textContent = "Last " + ($("windowSize")?.value || 50) + " ticks";
    if ($("digitGrid")) $("digitGrid").innerHTML = counts.map((c,d)=>'<div class="digit-cell"><div class="n">'+d+'</div><div class="pct">'+(total?(c/total*100).toFixed(1):"0.0")+'%</div><div class="count">'+c+'</div></div>').join("");
    if ($("eoHistory")) $("eoHistory").innerHTML = ticks.slice().reverse().slice(0,50).map(t=>'<span class="eo-chip '+(t.digit%2?"odd":"")+'">'+t.digit+' · '+(t.digit%2?"O":"E")+'</span>').join("") || '<span class="muted-text">No ticks yet</span>';
    if ($("tickTape")) $("tickTape").innerHTML = ticks.slice().reverse().slice(0,35).map(t=>'<div class="tick-item"><b>'+t.quote+'</b><em>'+t.digit+'</em><small>'+new Date(t.epoch*1000).toLocaleTimeString()+'</small></div>').join("") || '<span class="muted-text">Waiting for live market data…</span>';
  }
  function addTick(t) {
    const epoch = Number(t.epoch);
    if (state.ticks.length && state.ticks[state.ticks.length-1].epoch === epoch) return;
    state.ticks.push({quote:t.quote,digit:digitOf(t.quote,t.pip_size),epoch:epoch});
    const max = Number($("windowSize")?.value || 50);
    if (state.ticks.length > max) state.ticks = state.ticks.slice(-max);
    render();
    onMarketTick(state.ticks[state.ticks.length-1]);
  }
  function scheduleFeedReconnect() {
    if (state.publicReconnectTimer) return;
    const delay=Math.min(30000,1000*Math.pow(2,state.publicReconnectAttempt++));
    state.publicReconnectTimer=setTimeout(()=>{state.publicReconnectTimer=null;connectFeed();},delay);
  }
  function connectFeed() {
    if (state.publicReconnectTimer) { clearTimeout(state.publicReconnectTimer); state.publicReconnectTimer=null; }
    if (state.publicPingTimer) clearInterval(state.publicPingTimer);
    if (state.publicWs) { state.publicWs.onclose = null; state.publicWs.close(); }
    const symbol = $("marketSelect")?.value || "1HZ100V";
    const ws = new WebSocket("wss://api.derivws.com/trading/v1/options/ws/public");
    state.publicWs = ws;
    ws.onopen = () => {
      ws.send(JSON.stringify({ticks:symbol,subscribe:1}));
      state.publicReconnectAttempt=0;
      if ($("feedStatus")) $("feedStatus").textContent = "CONNECTED";
      $("connectionPill")?.classList.add("ok");
      if (state.publicPingTimer) clearInterval(state.publicPingTimer);
      state.publicPingTimer=setInterval(()=>{if(ws.readyState===WebSocket.OPEN) ws.send(JSON.stringify({ping:1}));},30000);
    };
    ws.onmessage = ev => {
      let m; try { m=JSON.parse(ev.data); } catch { return; }
      if (m.error) { show(m.error.message,true); return; }
      if (m.msg_type === "tick" && m.tick) addTick(m.tick);
    };
    ws.onerror = () => { if ($("feedStatus")) $("feedStatus").textContent="FEED ERROR"; };
    ws.onclose = ev => {
      if (state.publicPingTimer) clearInterval(state.publicPingTimer);
      if ($("feedStatus")) $("feedStatus").textContent="DISCONNECTED · "+ev.code;
      show("Market feed disconnected · reconnecting automatically…",true);
      scheduleFeedReconnect();
    };
  }
  async function loadSession() {
    try {
      const s = await fetch("/api/session").then(r=>r.json());
      if (s.connected) {
        $("loginBtn")?.classList.add("hidden"); $("logoutBtn")?.classList.remove("hidden");
        $("accountConnect")?.classList.add("hidden"); $("accountControls")?.classList.remove("hidden");
        $("tradeModeTag").textContent="OAUTH CONNECTED"; $("accountLabel").textContent="Select a trading account";
        $("balanceLabel").textContent="Deriv authorised · account not selected"; await loadAccounts();
      } else {
        $("loginBtn")?.classList.remove("hidden"); $("logoutBtn")?.classList.add("hidden");
        $("accountConnect")?.classList.remove("hidden"); $("accountControls")?.classList.add("hidden");
        $("tradeModeTag").textContent="NOT CONNECTED"; $("accountLabel").textContent="Not connected";
        $("balanceLabel").textContent="Connect Deriv to load accounts";
      }
    } catch {}
  }
  async function loadAccounts() {
    try {
      const r=await fetch("/api/accounts"), data=await r.json();
      if(!r.ok) throw new Error(data.error || "Unable to load accounts");
      const p=data?.data ?? data;
      state.accounts=Array.isArray(p)?p:(Array.isArray(p?.accounts)?p.accounts:(p?.account_id?[p]:(Array.isArray(data?.accounts)?data.accounts:[])));
      let demos=state.accounts.filter(a=>String(a.account_type||"").toLowerCase()==="demo" || String(a.account_type||"").toLowerCase().includes("virtual") || a.is_virtual===true || String(a.account_id||a.id||"").toUpperCase().startsWith("VRTC"));
      if(!demos.length) {
        $("accountLabel").textContent="Preparing demo Options account…";
        $("balanceLabel").textContent="Creating a USD demo account; no real funds are used";
        $("tradeModeTag").textContent="SETTING UP DEMO";
        const createdResponse=await fetch("/api/accounts/demo",{method:"POST"});
        const createdData=await createdResponse.json();
        if(!createdResponse.ok) throw new Error(createdData.error||"Could not prepare demo Options account");
        const account=createdData?.data;
        if(account?.account_id) state.accounts.push(account);
        demos=state.accounts.filter(a=>String(a.account_type||"").toLowerCase()==="demo" || a.is_virtual===true || String(a.account_id||a.id||"").toUpperCase().startsWith("VRTC"));
      }
      const select=$("accountSelect");
      select.innerHTML='<option value="">Select DEMO account</option>'+state.accounts.map(a=>{
        const id=a.account_id||a.id||"";
        const demo=String(a.account_type||"").toLowerCase()==="demo" || String(a.account_type||"").toLowerCase().includes("virtual") || a.is_virtual===true || String(id).toUpperCase().startsWith("VRTC");
        return '<option value="'+String(id).replace(/"/g,"")+'" '+(demo?"":"disabled")+'>'+id+' · '+(demo?"DEMO":"REAL — LOCKED")+' · '+(a.currency||"")+'</option>';
      }).join("");
      if(!demos.length) throw new Error("Deriv did not return a demo Options account.");
      $("accountLabel").textContent="Choose your DEMO account";
      $("balanceLabel").textContent=demos.length+" demo Options account(s) available";
      $("tradeModeTag").textContent="DEMO READY";
      select.value=String(demos[0].account_id||demos[0].id||"");
      show("Demo Options account found. Connecting it automatically…");
      await chooseAccount();
    } catch(e) {
      $("accountLabel").textContent="Demo setup required";
      $("balanceLabel").textContent=e.message;
      $("tradeModeTag").textContent="DEMO SETUP ERROR";
      show(e.message,true);
    }
  }
  function setControls(ready) {
    $("startBot").disabled=!ready; $("pauseBot").disabled=true; $("stopBot").disabled=true;
    $("dockStart").disabled=!ready; $("dockPause").disabled=true; $("dockStop").disabled=true;
  }
  function scheduleTradeReconnect() {
    if(state.manualAccountClose || !state.account || state.tradeReconnectTimer) return;
    const delay=Math.min(30000,1000*Math.pow(2,state.tradeReconnectAttempt++));
    status("Demo disconnected · reconnecting in "+Math.ceil(delay/1000)+"s");
    state.tradeReconnectTimer=setTimeout(()=>{state.tradeReconnectTimer=null;connectTradeSocket(true);},delay);
  }
  async function connectTradeSocket(isReconnect=false) {
    if(!state.account || state.manualAccountClose) return;
    try {
      const r=await fetch("/api/account/otp",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({accountId:state.account.id})});
      const data=await r.json();
      if(!r.ok) throw new Error(data.error||"Could not refresh Deriv connection");
      const url=data?.data?.url||data?.url;
      if(!url || !String(url).includes("/ws/demo")) throw new Error("Deriv did not return a demo-only WebSocket URL.");
      state.account.url=url;
      const ws=new WebSocket(url); state.tradeWs=ws;
      ws.onopen=()=>{
        if(ws!==state.tradeWs) return;
        state.tradeReconnectAttempt=0; state.socketReady=true;
        ws.send(JSON.stringify({balance:1,subscribe:1,req_id:nextReq()}));
        if(state.tradePingTimer) clearInterval(state.tradePingTimer);
        state.tradePingTimer=setInterval(()=>{if(ws.readyState===WebSocket.OPEN) ws.send(JSON.stringify({ping:1,req_id:nextReq()}));},30000);
        $("accountLabel").textContent=state.account.id+" · DEMO";
        $("balanceLabel").textContent="Demo account connected · "+state.currency;
        $("tradeModeTag").textContent="DEMO CONNECTED";
        $("accountNote").textContent="Demo account authenticated. Real trading is blocked.";
        setControls(true);
        status(state.running?(state.paused?"PAUSED · demo connection restored":"BOT RUNNING · connection restored"): "Demo connected · ready to start");
        show(isReconnect?"Deriv demo connection restored automatically.":"Demo account connected. Bot is ready; no trade is placed until you press Start.");
        for(const item of state.active.values()) {
          if(!item.settled) ws.send(JSON.stringify({proposal_open_contract:1,contract_id:Number(item.id),subscribe:1,req_id:nextReq()}));
        }
      };
      ws.onmessage=onTradeMessage;
      ws.onerror=()=>{if(ws!==state.tradeWs)return;state.socketReady=false;setControls(false);status("Demo connection interrupted · reconnecting");};
      ws.onclose=(ev)=>{
        if(ws!==state.tradeWs) return;
        if(state.tradePingTimer){clearInterval(state.tradePingTimer);state.tradePingTimer=null;}
        state.socketReady=false;setControls(false);
        for(const [id,p] of state.requestMap){clearTimeout(p.timer);p.reject(new Error("Deriv connection dropped; request outcome may need checking."));state.requestMap.delete(id);}
        status("Demo disconnected · reconnecting automatically");
        show("Deriv demo connection dropped · reconnecting automatically…",true);
        scheduleTradeReconnect();
      };
    } catch(e) {
      state.socketReady=false;setControls(false);
      if(String(e.message).includes("expired") || String(e.message).includes("Connect again") || String(e.message).includes("401")) {
        state.running=false;state.paused=false;state.stopped=true;
        status("Deriv login expired · reconnect your account");
        show("Deriv authorisation expired. Please connect Deriv again.",true);
        return;
      }
      show("Demo reconnect attempt failed · will retry automatically: "+e.message,true);
      scheduleTradeReconnect();
    }
  }
  async function chooseAccount() {
    const id=$("accountSelect")?.value;
    if(!id) return show("Select a DEMO account. Real accounts cannot be used.",true);
    const account=state.accounts.find(a=>String(a.account_id||a.id)===String(id));
    const type=String(account?.account_type||account?.type||"").toLowerCase();
    if(!(type.includes("demo")||type.includes("virtual")||account?.is_virtual===true||String(id).toUpperCase().startsWith("VRTC"))) return show("REAL ACCOUNT BLOCKED. Select a demo account.",true);
    try {
      state.manualAccountClose=false;
      if(state.tradeReconnectTimer){clearTimeout(state.tradeReconnectTimer);state.tradeReconnectTimer=null;}
      if(state.tradePingTimer){clearInterval(state.tradePingTimer);state.tradePingTimer=null;}
      if(state.tradeWs){state.tradeWs.onclose=null;state.tradeWs.close();}
      setControls(false);status("Connecting to Deriv demo account…");
      state.account={id:id,url:""};
      state.currency=account.currency||"USD";
      await connectTradeSocket(false);
    } catch(e) {state.socketReady=false;setControls(false);status("Account connection failed");show(e.message,true);}
  }
  function send(obj) {
    if(!state.tradeWs || state.tradeWs.readyState!==WebSocket.OPEN) throw new Error("Demo trading connection is not open");
    state.tradeWs.send(JSON.stringify(obj));
  }
  function request(payload, timeoutMs) {
    const id=nextReq(); payload.req_id=id;
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{state.requestMap.delete(id);reject(new Error("Deriv request timed out"));},timeoutMs||12000);
      state.requestMap.set(id,{resolve:resolve,reject:reject,timer:timer});
      try { send(payload); } catch(e) { clearTimeout(timer);state.requestMap.delete(id);reject(e); }
    });
  }
  function onTradeMessage(ev) {
    let m; try {m=JSON.parse(ev.data);} catch{return;}
    if(m.req_id && state.requestMap.has(m.req_id)) {
      const p=state.requestMap.get(m.req_id); state.requestMap.delete(m.req_id);clearTimeout(p.timer);
      if(m.error) p.reject(new Error(m.error.message||"Deriv rejected request")); else p.resolve(m);
    }
    if(m.error) { show(m.error.message,true); return; }
    if(m.msg_type==="tick" && m.tick) addTick(m.tick);
    if(m.msg_type==="balance" && m.balance) $("balanceLabel").textContent="DEMO · "+m.balance.currency+" "+money(m.balance.balance);
    if(m.msg_type==="proposal_open_contract" && m.proposal_open_contract) handleContract(m.proposal_open_contract);
  }
  async function buyContract(contractType, barrier, stake, kind, batchId) {
    const symbol=$("marketSelect").value;
    const proposalMsg=await request({
      proposal:1,amount:Number(stake),basis:"stake",contract_type:contractType,
      currency:state.currency,duration:1,duration_unit:"t",barrier:String(barrier),
      underlying_symbol:symbol
    });
    const proposal=proposalMsg.proposal;
    if(!proposal?.id || !Number.isFinite(Number(proposal.ask_price))) throw new Error("Deriv returned an invalid price proposal");
    const buyMsg=await request({buy:proposal.id,price:Number(proposal.ask_price)});
    const bought=buyMsg.buy;
    if(!bought?.contract_id) throw new Error("Deriv did not confirm the purchase");
    const item={id:String(bought.contract_id),kind:kind,batchId:batchId,stake:Number(stake),settled:false,profit:null};
    state.active.set(item.id,item);
    send({proposal_open_contract:1,contract_id:Number(bought.contract_id),subscribe:1,req_id:nextReq()});
    addHistory("OPEN",kind+" "+barrier,item.stake,"Contract "+item.id);
    status("Trade opened · "+kind+" · "+money(item.stake)+" "+state.currency);
    return item;
  }
  async function enterNormal() {
    if(state.pendingOrder) return;
    state.pendingOrder=true;
    const base=Number($("stake").value), cap=Number($("maxStake").value);
    if(!(base>0) || base>cap) { state.pendingOrder=false; return stopWithError("Stake must be above zero and within the maximum stake cap."); }
    state.currentStake=Math.min(state.currentStake||base,cap);
    try { await buyContract("DIGITOVER",2,state.currentStake,"OVER 2",null); }
    catch(e){ stopWithError("Could not open Over 2: "+e.message); }
    finally { state.pendingOrder=false; }
  }
  async function enterRecovery() {
    if(!state.recoveryPending || !state.running || state.paused || state.pendingOrder) return;
    state.pendingOrder=true; state.recoveryPending=false;
    const base=Number($("stake").value), mult=Number($("multiplier").value), cap=Number($("maxStake").value);
    const stake=Math.min(state.recoveryStake || base*mult,cap);
    if(!(stake>0) || !(mult>=1)) return stopWithError("Invalid recovery stake or multiplier.");
    const batch="R"+Date.now();
    state.recoveryBatch={id:batch,items:[],done:0,net:0,stake:stake};
    try {
      // Both proposals are requested and bought on the same market tick.
      const results=await Promise.all([
        buyContract("DIGITOVER",5,stake,"RECOVERY OVER 5",batch),
        buyContract("DIGITUNDER",5,stake,"RECOVERY UNDER 5",batch)
      ]);
      
      status("Recovery pair opened · Over 5 + Under 5");
    } catch(e) { stopWithError("Recovery pair failed: "+e.message+" · bot stopped to prevent uncontrolled staking."); }
    finally { state.pendingOrder=false; }
  }
  function onMarketTick(tick) {
    if(!state.running || state.paused || !state.socketReady) return;
    if(state.recoveryPending) { if(!state.pendingOrder) enterRecovery(); return; }
    if(state.recoveryBatch || state.active.size || state.pendingOrder) return;
    const n=state.ticks.length;
    if(n<2 || state.lastEntryEpoch===tick.epoch) return;
    const last=state.ticks[n-1], prev=state.ticks[n-2];
    if([0,1,2].includes(last.digit) && [0,1,2].includes(prev.digit)) {
      state.lastEntryEpoch=tick.epoch;
      enterNormal();
    }
  }
  function handleContract(c) {
    const id=String(c.contract_id||""); const item=state.active.get(id);
    if(!item || item.settled) return;
    if(c.is_sold || c.is_expired) {
      item.settled=true; item.profit=Number(c.profit||0);
      addHistory(item.profit>0?"WIN":"LOSS",item.kind,item.stake,(item.profit>=0?"+":"")+money(item.profit)+" "+state.currency);
      state.active.delete(id);
      if(item.kind==="OVER 2") {
        if(item.profit>0) {
          state.wins++; state.currentStake=Number($("stake").value);
          if(state.wins>=Number($("stopWins").value)) finishBot("Profit target reached: "+state.wins+" profitable trades.");
        } else {
          state.wins=0; // A losing normal trade breaks the consecutive-win streak.
          state.recoveryStake=Math.min(Number($("stake").value)*Number($("multiplier").value),Number($("maxStake").value));
          state.recoveryPending=true;
          status("Over 2 lost · recovery pair queued for next tick");
        }
      } else if(item.batchId && state.recoveryBatch && item.batchId===state.recoveryBatch.id) {
        state.recoveryBatch.done++; state.recoveryBatch.net+=item.profit;
        if(state.recoveryBatch.done===2) {
          const net=state.recoveryBatch.net; const batchStake=state.recoveryBatch.stake; state.recoveryBatch=null;
          if(net>0) {
            state.wins++; state.currentStake=Number($("stake").value);
            if(state.wins>=Number($("stopWins").value)) finishBot("Profit target reached: "+state.wins+" profitable trades.");
            else status("Recovery pair net profit "+money(net)+" "+state.currency+" · scanning again");
          } else {
            state.wins=0; // A non-profitable recovery batch breaks the consecutive-win streak.
            state.recoveryStake=Math.min(batchStake*Number($("multiplier").value),Number($("maxStake").value));
            state.currentStake=state.recoveryStake; state.recoveryPending=true;
            status("Recovery pair net "+money(net)+" · next recovery queued");
          }
        }
      }
      if(state.running && !state.paused && !state.recoveryPending && !state.recoveryBatch && state.active.size===0) status("Trade settled · scanning last two digits");
      updateTradeButtons();
    }
  }
  function addHistory(result,kind,stake,detail) {
    state.history.unshift({result:result,kind:kind,stake:stake,detail:detail,time:new Date().toLocaleTimeString()});
    state.history=state.history.slice(0,50);
    if($("tradeHistory")) $("tradeHistory").innerHTML=state.history.map(h=>'<div class="trade-row"><b>'+h.result+'</b><span>'+h.kind+' · '+money(h.stake)+' '+state.currency+'</span><small>'+h.detail+' · '+h.time+'</small></div>').join("");
  }
  function updateTradeButtons() {
    $("pauseBot").disabled=!state.running; $("stopBot").disabled=state.stopped;
    $("dockPause").disabled=!state.running; $("dockStop").disabled=state.stopped;
  }
  function finishBot(message) {
    state.running=false;state.paused=false;state.stopped=true;state.recoveryPending=false;
    setControls(state.socketReady);updateTradeButtons();status("Bot stopped · "+message);
    show(message);
  }
  function stopWithError(message) {
    state.running=false;state.paused=false;state.stopped=true;state.recoveryPending=false;
    setControls(state.socketReady);updateTradeButtons();status("BOT STOPPED · "+message);show(message,true);
  }
  function startBot() {
    if(!state.socketReady || !state.account || !String(state.account.url).includes("/ws/demo")) return show("Connect a DEMO account first. Real trading is blocked.",true);
    const base=Number($("stake").value), cap=Number($("maxStake").value), mult=Number($("multiplier").value), target=Number($("stopWins").value);
    if(!(base>0&&cap>=base&&mult>=1&&target>=1)) return show("Check stake, maximum stake, multiplier and win target settings.",true);
    state.baseStake=base;state.currentStake=base;state.wins=0;state.running=true;state.paused=false;state.stopped=false;
    state.recoveryPending=false;state.recoveryBatch=null;state.lastEntryEpoch=null;
    $("pauseBot").textContent="Ⅱ Pause";$("dockPause").textContent="Ⅱ";
    $("startBot").disabled=true;$("dockStart").disabled=true;updateTradeButtons();
    status("BOT RUNNING · DEMO ONLY · waiting for two qualifying digits");
    show("Bot started on DEMO. Normal entries require the last two digits to both be 0, 1 or 2.");
  }
  function pauseBot() {
    if(!state.running)return;
    state.paused=!state.paused;
    $("pauseBot").textContent=state.paused?"▶ Resume":"Ⅱ Pause";
    $("dockPause").textContent=state.paused?"▶":"Ⅱ";
    status(state.paused?"PAUSED · open contracts are still monitored":"RESUMED · scanning for the entry rule");
    updateTradeButtons();
  }
  function stopBot() {
    state.running=false;state.paused=false;state.stopped=true;state.recoveryPending=false;
    $("pauseBot").textContent="Ⅱ Pause";$("dockPause").textContent="Ⅱ";
    status("STOPPED · no new trades; existing contracts remain monitored");
    $("startBot").disabled=!state.socketReady;$("dockStart").disabled=!state.socketReady;updateTradeButtons();
  }
  $("loginBtn")?.addEventListener("click",()=>location.href="/oauth/login");
  $("loginBtn2")?.addEventListener("click",()=>location.href="/oauth/login");
  $("selectAccountBtn")?.addEventListener("click",chooseAccount);
  $("refreshBtn")?.addEventListener("click",()=>{hideNotice();connectFeed();});
  $("marketSelect")?.addEventListener("change",()=>{state.ticks=[];render();connectFeed();});
  $("windowSize")?.addEventListener("change",()=>{state.ticks=state.ticks.slice(-Number($("windowSize").value));render();});
  $("logoutBtn")?.addEventListener("click",async()=>{state.manualAccountClose=true;state.running=false;if(state.tradeReconnectTimer)clearTimeout(state.tradeReconnectTimer);await fetch("/oauth/logout",{method:"POST"});location.reload();});
  $("startBot")?.addEventListener("click",startBot);
  $("dockStart")?.addEventListener("click",()=>$("startBot")?.click());
  $("dockOpen")?.addEventListener("click",()=>$("botBody")?.scrollIntoView({behavior:"smooth"}));
  $("pauseBot")?.addEventListener("click",pauseBot);
  $("dockPause")?.addEventListener("click",pauseBot);
  $("stopBot")?.addEventListener("click",stopBot);
  $("dockStop")?.addEventListener("click",stopBot);
  $("collapseBot")?.addEventListener("click",()=>$("botBody")?.classList.toggle("hidden-body"));
  $("clearHistory")?.addEventListener("click",()=>{state.history=[];$("tradeHistory").innerHTML='<div class="empty-state">No trades recorded in this session.</div>';});
  $("botFile")?.addEventListener("change",e=>{
    const f=e.target.files?.[0];if(!f)return;
    const reader=new FileReader();reader.onload=()=>{$("botName").textContent=f.name;$("botType").textContent=f.type||"Local file";$("botPreview").textContent=String(reader.result).slice(0,12000);$("botDrop")?.classList.add("hidden");$("botLoaded")?.classList.remove("hidden");};reader.readAsText(f);
  });
  $("removeBot")?.addEventListener("click",()=>{$("botLoaded")?.classList.add("hidden");$("dropZone")?.classList.remove("hidden");});
  connectFeed();loadSession();setControls(false);status("Bot stopped · connect a demo account");
})();