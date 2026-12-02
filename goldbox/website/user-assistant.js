// Chat is ephemeral and deliberately never reads the current song or browser URL.
(() => {
  const form=document.getElementById("assistant-form"), input=document.getElementById("assistant-prompt"), messages=document.getElementById("assistant-messages"), status=document.getElementById("assistant-status"), send=document.getElementById("assistant-send"), clear=document.getElementById("assistant-clear");
  if(!form)return;
  let history=[], pending=false, generation=0, clientLoader=null;
  function loadVerificationClient(){
    if(window.BetaRoxAI)return Promise.resolve(window.BetaRoxAI);
    if(clientLoader)return clientLoader;
    clientLoader=new Promise((resolve,reject)=>{
      const script=document.createElement("script");
      script.src="/editor/player/ai-session.js?v=1";script.async=true;
      const timer=setTimeout(()=>fail(),15000);
      function fail(){clearTimeout(timer);script.remove();reject(Error("Human verification could not load. Refresh and try again."));}
      script.onerror=fail;script.onload=()=>{clearTimeout(timer);if(window.BetaRoxAI)resolve(window.BetaRoxAI);else fail();};
      document.head.appendChild(script);
    }).catch(error=>{clientLoader=null;throw error;});
    return clientLoader;
  }
  async function protectedFetch(path,init){
    if(window.BetaRoxAI)return window.BetaRoxAI.fetch(path,init);
    const response=await fetch(path,init);
    if(response.status!==401)return response;
    let data;try{data=await response.clone().json();}catch{return response;}
    if(data.code!=="verification_required")return response;
    const client=await loadVerificationClient();
    return client.fetch(path,init);
  }
  function show(role,text){
    const turn=document.createElement("p"), label=document.createElement("strong");
    label.textContent=role==="user"?"You: ":"Assistant: ";
    turn.append(label,document.createTextNode(text));messages.append(turn);
    while(messages.children.length>10)messages.firstElementChild.remove();
    messages.scrollTop=messages.scrollHeight;
  }
  // Keep editor shortcuts from intercepting text entry or chat buttons.
  form.addEventListener("keydown",e=>e.stopPropagation());
  form.addEventListener("keyup",e=>e.stopPropagation());
  clear.addEventListener("click",()=>{generation++;history=[];messages.replaceChildren();input.value="";status.textContent="";pending=false;send.disabled=false;});
  form.addEventListener("submit",async e=>{
    e.preventDefault();
    const prompt=input.value.trim();if(pending||prompt.length<3||prompt.length>500){if(!pending)status.textContent="Write a question of 3–500 characters.";return;}
    const id=++generation;pending=true;send.disabled=true;status.textContent="Thinking…";
    try{
      const response=await protectedFetch("/api/features",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({prompt,history})});
      const data=await response.json();if(!response.ok)throw Error(data.error||"Request failed.");
      if(typeof data.reply!=="string")throw Error("No answer received.");
      if(id!==generation)return;
      show("user",prompt);show("model",data.reply);if(input.value.trim()===prompt)input.value="";history=[...history,{role:"user",text:prompt},{role:"model",text:data.reply}].slice(-8);status.textContent="";
    }catch(error){if(id===generation)status.textContent=error.message||"Unable to answer. Try again.";}
    finally{if(id===generation){pending=false;send.disabled=false;}}
  });
})();