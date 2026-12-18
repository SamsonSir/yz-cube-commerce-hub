const form = document.querySelector('#login');
const button = form.querySelector('button');
const output = document.querySelector('output');
const progressPath='/cockpit/shops/ziniao-login/progress';
let submitting=false;
let latestMessage='';
let failures=0;
let redirecting=false;
const pause=document.querySelector('#pause');
pause.onclick=async()=>{
 pause.disabled=true;
 try{
  const result=await fetch('/cockpit/shops/ziniao-login/pause',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
  if(!result.ok)throw Error();
  form.elements.remember.checked=false;
  await showProgress();
 }catch{output.textContent='暂停失败，请稍后重试。';}
 finally{pause.disabled=false;}
};
function showConnected(){
  if(redirecting)return;
  redirecting=true;button.disabled=true;
  output.textContent='两家店铺已打开，正在返回店铺管理。';
  setTimeout(()=>location.replace('/cockpit/shops?ziniao=connected'),800);
}
async function showProgress(){
  try{
    const response=await fetch(progressPath,{cache:'no-store',signal:AbortSignal.timeout(6000)});
    if(!response.ok)throw Error('进度查询失败');
    const data=await response.json();
    const progress=typeof data.message==='object'&&data.message?data.message:data;
    failures=0;
    document.querySelector('#auto').textContent=data.enabled?'自动恢复已启用':'自动恢复未启用';
    pause.hidden=!data.enabled;pause.disabled=data.busy;
    const labels={offline:'紫鸟窗口已断开',login:'请在服务器完成虾皮验证',saved:'今日费用已写入',failed:'采集失败',partial:'费用待补齐'};
    document.querySelector('#stores').replaceChildren(...(data.shops||[]).map(s=>{
     const p=document.createElement('p');
     p.textContent=s.name+' · '+(Date.now()-Date.parse(s.at)>1800000?'采集状态已过期':labels[s.state]||'等待首次采集')+(s.at?' · '+new Date(s.at).toLocaleString('zh-CN'):'');
     return p;
    }));
    button.disabled=submitting||progress.busy;
    if(typeof progress.message==='string'&&progress.message){latestMessage=progress.message;output.textContent=progress.message;}
  }catch{
    if(++failures>=2&&(submitting||button.disabled))output.textContent=(latestMessage?latestMessage+' ':'')+'暂时读不到服务器进度，正在重试。';
  }
}
button.disabled=false;
void showProgress();
setInterval(()=>void showProgress(),2000);
form.addEventListener('submit',async event=>{
  event.preventDefault();
  if(button.disabled)return;
  submitting=true;button.disabled=true;
  latestMessage='正在向服务器提交紫鸟登录请求…';
  output.textContent=latestMessage;
  try{
    const body=JSON.stringify(Object.fromEntries(new FormData(form)));
    form.elements.password.value='';
    const response=await fetch(form.action,{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body,signal:AbortSignal.timeout(610000)});
    const result=await response.json();
    if(result.state==='connected'){showConnected();return;}
    if(typeof result.message==='string'&&result.message){latestMessage=result.message;output.textContent=result.message;}
  }catch{
    output.textContent=(latestMessage?latestMessage+' ':'')+'提交连接已中断，正在核对服务器最终状态。';
  }finally{submitting=false;void showProgress();}
});
