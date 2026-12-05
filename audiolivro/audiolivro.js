
const el=id=>document.getElementById(id);
const text=el('bookText'),input=el('bookFile'),voice=el('bookVoice'),audio=el('bookAudio');
const info=el('importInfo'),status=el('bookStatus'),progress=el('bookProgress');
const generate=el('bookGenerate'),cancel=el('bookCancel'),result=el('bookResult');
const speed=el('bookSpeed'),wavButton=el('bookWAV');
let job=null,mp3=null,wav=null,previewURL='',title='audiolivro',importVersion=0;
const bookLanguage=el('bookLanguage'),bookGender=el('bookGender');
const voices={
 pt:[['pt_BR-faber-medium','Faber','male'],['pt_BR-edresson-low','Edresson','male'],['pt_BR-pivo-female','PiVo · SemFence','female']],
 en:[['en_US-ljspeech-high','LJ Speech','female'],['en_US-lessac-medium','Lessac','female'],['en_US-ryan-medium','Ryan','male']],
 es:[['es_ES-davefx-medium','DaveFX','male'],['es_ES-mls_9972-low','MLS 9972','female'],['es_ES-mls_10246-low','MLS 10246','female']],
 ru:[['ru_RU-dmitri-medium','Dmitri','male'],['ru_RU-irina-medium','Irina','female'],['ru_RU-denis-medium','Denis','male']]
};
function updateVoices(){
 const current=voice.value;
 const matches=voices[bookLanguage.value].filter(model=>bookGender.value==='all'||model[2]===bookGender.value);
 voice.replaceChildren(...matches.map(([id,name,gender])=>new Option(name+' · '+(gender==='female'?'Feminina':'Masculina'),id)));
 if(matches.some(model=>model[0]===current))voice.value=current;
 generate.disabled=!matches.length||!!job||input.disabled;
 el('bookVoiceInfo').textContent=matches.length?'':'Nenhuma voz deste tipo disponível para este idioma.';
}
bookLanguage.onchange=bookGender.onchange=updateVoices;
updateVoices();

function parseXML(source){
 const doc=new DOMParser().parseFromString(source,'application/xml');
 if(doc.getElementsByTagName('parsererror').length)throw Error('O EPUB contém uma seção inválida.');
 return doc;
}
const byName=(doc,name)=>[...doc.getElementsByTagNameNS('*',name)];
function bookPath(base,path){
 const url=new URL(path.split('#')[0],'https://epub.invalid/'+base);
 if(url.origin!=='https://epub.invalid')throw Error('O EPUB referencia uma seção externa.');
 return decodeURIComponent(url.pathname.slice(1));
}
async function epubText(file){
 const {unzipSync}=await import('/app/audiolivro/voice/fflate.js');
 let unpacked=0;
 const entries=unzipSync(new Uint8Array(await file.arrayBuffer()),{filter(entry){
  if(!/\.(?:xml|opf|xhtml|html|htm)$/i.test(entry.name))return false;
  unpacked+=entry.originalSize;
  if(unpacked>256*1024*1024)throw Error('As seções descompactadas do EPUB são grandes demais para abrir com segurança.');
  return true;
 }});
 const decoder=new TextDecoder();
 const read=path=>{
  if(!Object.hasOwn(entries,path))throw Error('Uma seção do EPUB está ausente ou protegida.');
  return parseXML(decoder.decode(entries[path]));
 };
 const packagePath=byName(read('META-INF/container.xml'),'rootfile')[0]?.getAttribute('full-path');
 if(!packagePath)throw Error('O EPUB não contém um índice de leitura.');
 const packageDoc=read(packagePath);
 const manifest=new Map(byName(packageDoc,'item').map(item=>[item.getAttribute('id'),item]));
 const paragraphs=[];
 for(const ref of byName(packageDoc,'itemref')){
  if(ref.getAttribute('linear')==='no')continue;
  const item=manifest.get(ref.getAttribute('idref'));
  if(!item)throw Error('O índice do EPUB aponta para uma seção ausente.');
  const type=item.getAttribute('media-type');
  if(type!=='application/xhtml+xml'&&type!=='text/html')continue;
  const doc=read(bookPath(packagePath,item.getAttribute('href')));
  for(const name of ['script','style','nav','rt','rp'])for(const node of byName(doc,name))node.remove();
  const body=byName(doc,'body')[0];
  if(!body)continue;
  for(const node of body.querySelectorAll('p,div,section,li,h1,h2,h3,h4,h5,h6,br,blockquote,tr')){
   node.after(doc.createTextNode('\n'));
  }
  paragraphs.push(body.textContent.trim());
 }
 return paragraphs.join('\n\n');
}
async function pdfText(file){
 const pdf=await import('/app/audiolivro/voice/pdf.mjs');
 pdf.GlobalWorkerOptions.workerSrc='/app/audiolivro/voice/pdf.worker.mjs';
 const task=pdf.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false,
  cMapUrl:'/app/audiolivro/voice/cmaps/',cMapPacked:true,standardFontDataUrl:'/app/audiolivro/voice/standard_fonts/'});
 try{
  const doc=await task.promise, pages=[];
  for(let n=1;n<=doc.numPages;n++){
   info.textContent='Lendo página '+n+' de '+doc.numPages+'…';
   const page=await doc.getPage(n),data=await page.getTextContent();
   pages.push(data.items.map(item=>typeof item.str==='string'?item.str+(item.hasEOL?'\n':' '):'').join('').trim());
   page.cleanup();
  }
  return pages.join('\n\n');
 }finally{await task.destroy()}
}
input.onchange=async()=>{
 const file=input.files[0];
 if(!file||job)return;
 const version=++importVersion;
 input.disabled=true;generate.disabled=true;text.disabled=true;
 info.textContent='Abrindo '+file.name+'…';
 try{
  const ext=file.name.split('.').pop().toLowerCase();
  if(ext==='epub'||ext==='pdf')await voiceSetup;
  const content=ext==='txt'?await file.text():ext==='pdf'?await pdfText(file):ext==='epub'?await epubText(file):'';
  if(version!==importVersion)return;
  if(!content.trim())throw Error('Nenhum texto legível foi encontrado. Use um PDF com texto selecionável, EPUB sem proteção ou TXT.');
  text.value=content;title=file.name.replace(/\.[^.]+$/,'');info.textContent=file.name+' importado. Você pode revisar o texto.';
 }catch(error){if(version===importVersion)info.textContent=error.message}
 finally{if(version===importVersion){input.value='';input.disabled=false;text.disabled=false;updateVoices()}}
};
function* batches(source){
 let start=0;
 while(start<source.length){
  let end=Math.min(source.length,start+4200);
  if(end<source.length){
   const line=source.lastIndexOf('\n',end-1),space=source.lastIndexOf(' ',end-1);
   if(line>start+2100)end=line+1;
   else if(space>start+2100)end=space+1;
   else if(/[\uD800-\uDBFF]/.test(source[end-1]))end--;
  }
  const part=source.slice(start,end).trim();start=end;
  if(part)yield {part,end};
 }
}
async function prepareVoice(){
 if(!navigator.serviceWorker)throw Error('Este navegador não permite preparar a voz local.');
 await navigator.serviceWorker.register('/app/audiolivro/sw.js');
 if(navigator.serviceWorker.controller?.scriptURL.endsWith('/app/audiolivro/sw.js'))return;
 await new Promise((resolve,reject)=>{
  const changed=()=>{if(!navigator.serviceWorker.controller?.scriptURL.endsWith('/app/audiolivro/sw.js'))return;clearTimeout(timer);navigator.serviceWorker.removeEventListener('controllerchange',changed);resolve()};
  const timer=setTimeout(()=>{navigator.serviceWorker.removeEventListener('controllerchange',changed);reject(Error('Atualize a página para ativar as vozes locais.'))},10000);
  navigator.serviceWorker.addEventListener('controllerchange',changed);
  changed();
 });
}
function speak(session,part,voiceId){
 return new Promise((resolve,reject)=>{
  session.reject=reject;
  session.worker.onerror=()=>reject(Error('A voz local não pôde ser iniciada.'));
  session.worker.onmessage=({data})=>{
   if(job!==session)return;
   if(data.status){status.textContent='Parte '+session.index+' · '+data.status;return}
   if(data.error)reject(Error(data.error));
   else resolve(data);
  };
  session.worker.postMessage({text:part,voice:voiceId});
 });
}
function resetResult(){
 audio.pause();audio.removeAttribute('src');audio.load();
 if(previewURL)URL.revokeObjectURL(previewURL);
 previewURL='';mp3=null;wav=null;result.hidden=true;
}
generate.onclick=async()=>{
 if(job||!voice.value)return;
 const source=text.value.trim();
 if(!source){status.textContent='Importe um arquivo ou cole o texto.';return}
 resetResult();
 const session={worker:null,reject:null,index:0};job=session;
 generate.disabled=true;input.disabled=true;text.disabled=true;voice.disabled=true;bookLanguage.disabled=true;bookGender.disabled=true;cancel.hidden=false;
 progress.hidden=false;progress.max=source.length;progress.value=0;
 status.textContent='Preparando a voz…';
 try{
  await voiceSetup;
  if(job!==session)return;
  session.worker=new Worker('/app/audiolivro/voice/worker.js?rev=voices2',{type:'module'});
  const mpeg=[],pcm=[];
  let header=null,bytes=0;
  for(const {part,end} of batches(source)){
   session.index++;
   const data=await speak(session,part,voice.value);
   if(job!==session)return;
   if(!header)header=new DataView(await data.wav.slice(0,44).arrayBuffer());
   mpeg.push(data.mp3);
   bytes+=data.wav.size-44;
   if(bytes<=0xffffffff-36)pcm.push(data.wav.slice(44));
   else pcm.length=0;
   progress.value=end;
  }
  if(job!==session)return;
  mp3=new Blob(mpeg,{type:'audio/mpeg'});
  if(pcm.length){
   header.setUint32(4,bytes+36,true);header.setUint32(40,bytes,true);
   wav=new Blob([header.buffer,...pcm],{type:'audio/wav'});
  }
  wavButton.disabled=!wav;previewURL=URL.createObjectURL(mp3);audio.src=previewURL;
  speed.value='1';speed.oninput();
  result.hidden=false;progress.value=progress.max;
  status.textContent=wav?'Audiolivro pronto.':'Audiolivro pronto em MP3. O áudio excede a capacidade do formato WAV.';
  void notifyDone('Audiolivro pronto','A narração está disponível para ouvir ou baixar.');
 }catch(error){if(job===session)status.textContent=error.message}
 finally{release(session)}
};
function release(session){
 session.worker?.terminate();
 if(job!==session)return;
 job=null;input.disabled=false;text.disabled=false;voice.disabled=false;bookLanguage.disabled=false;bookGender.disabled=false;cancel.hidden=true;updateVoices();
}
cancel.onclick=()=>{
 if(!job)return;
 const session=job;release(session);session.reject?.(Error('Cancelado'));progress.hidden=true;status.textContent='Geração cancelada.';
};
speed.oninput=()=>{
 audio.playbackRate=Number(speed.value);
 el('bookSpeedValue').textContent=Number(speed.value).toLocaleString('pt-BR')+'×';
};
audio.addEventListener('loadedmetadata',speed.oninput);
function download(blob,ext){
 if(!blob)return;
 const url=URL.createObjectURL(blob),link=document.createElement('a');
 link.href=url;link.download=title.replace(/[\\/:*?"<>|]/g,'_')+'.'+ext;
 document.body.append(link);link.click();link.remove();
 setTimeout(()=>URL.revokeObjectURL(url),60000);
}
el('bookMP3').onclick=()=>download(mp3,'mp3');
wavButton.onclick=()=>download(wav,'wav');

const voiceSetup=prepareVoice().then(async()=>{
 if(!navigator.onLine)return;
 try{const cache=await caches.open('educashpro-speech-v1');await cache.addAll(['/app/audiolivro/','/app/audiolivro/audiolivro.js?v=1'])}catch{}
});
void voiceSetup.catch(()=>{});
const notifyInfo=el('speechNotifyInfo');
el('speechNotify').onclick=async()=>{
 try{
  if(!('Notification' in window))throw Error();
  const permission=await Notification.requestPermission();
  notifyInfo.textContent=permission==='granted'?'Avisos do dispositivo ativados.':'Os avisos de conclusão aparecerão nesta página.';
 }catch{notifyInfo.textContent='Este navegador oferece avisos de conclusão nesta página.'}
};
async function notifyDone(title,body){
 if(!('Notification' in window)||Notification.permission!=='granted')return;
 try{
  const registration=await navigator.serviceWorker.getRegistration('/app/audiolivro/');
  await registration.showNotification(title,{body});
 }catch{}
}
el('bookDeleteAudio').onclick=()=>{
 resetResult();progress.hidden=true;status.textContent='Áudio gerado excluído.';
};
el('bookClear').onclick=()=>{
 cancel.click();importVersion++;
 resetResult();title='audiolivro';input.value='';text.value='';info.textContent='';
 status.textContent='';progress.hidden=true;input.disabled=false;text.disabled=false;updateVoices();
};

const asrFile=el('asrFile'),asrText=el('asrText'),asrStatus=el('asrStatus');
const asrStart=el('asrStart'),asrCancel=el('asrCancel');
let asrJob=null;
function releaseASR(session){
 session.worker?.terminate();
 if(asrJob!==session)return;
 asrJob=null;asrStart.disabled=false;asrFile.disabled=false;asrCancel.hidden=true;
}
asrStart.onclick=async()=>{
 if(asrJob)return;
 const file=asrFile.files[0],language=el('asrLanguage').value;
 if(!file){asrStatus.textContent='Escolha um arquivo de áudio.';return}
 const session={worker:null};asrJob=session;asrStart.disabled=true;asrFile.disabled=true;asrCancel.hidden=false;
 asrText.value='';asrStatus.textContent='Preparando o arquivo de áudio…';
 try{
  const Context=window.AudioContext||window.webkitAudioContext;
  const Offline=window.OfflineAudioContext||window.webkitOfflineAudioContext;
  const ctx=new Context();
  let decoded;
  try{decoded=await ctx.decodeAudioData(await file.arrayBuffer())}finally{await ctx.close()}
  if(asrJob!==session)return;
  const resampler=new Offline(1,Math.max(1,Math.ceil(decoded.duration*16000)),16000);
  const source=resampler.createBufferSource();source.buffer=decoded;source.connect(resampler.destination);source.start();
  const samples=(await resampler.startRendering()).getChannelData(0);
  await voiceSetup;
  if(asrJob!==session)return;
  session.worker=new Worker('/app/audiolivro/voice/transcribe-worker.js',{type:'module'});
  const output=await new Promise((resolve,reject)=>{
   session.reject=reject;
   session.worker.onerror=()=>reject(Error('O transcritor local não pôde ser iniciado.'));
   session.worker.onmessage=({data})=>{
    if(asrJob!==session)return;
    if(data.status){asrStatus.textContent=data.status;return}
    if(data.error)reject(Error(data.error));else resolve(data.text);
   };
   session.worker.postMessage({samples,language},[samples.buffer]);
  });
  if(asrJob!==session)return;
  asrText.value=output;
  asrStatus.textContent=output?'Transcrição pronta. Revise o texto e a pontuação.':'Nenhuma fala reconhecida.';
  void notifyDone('Transcrição concluída',asrStatus.textContent);
 }catch(error){if(asrJob===session)asrStatus.textContent=error.message}
 finally{releaseASR(session)}
};
asrCancel.onclick=()=>{
 if(!asrJob)return;
 const session=asrJob;releaseASR(session);session.reject?.(Error('Cancelado'));asrStatus.textContent='Transcrição cancelada.';
};
el('asrDelete').onclick=()=>{asrCancel.click();asrText.value='';asrStatus.textContent='Transcrição excluída.'};
el('asrClear').onclick=()=>{asrCancel.click();asrFile.value='';asrText.value='';asrStatus.textContent=''};
el('asrDownload').onclick=()=>{
 if(!asrText.value.trim()){asrStatus.textContent='Nenhuma transcrição disponível.';return}
 const name=title;
 try{title=(asrFile.files[0]?.name||'Transcrição').replace(/\.[^.]+$/,'');download(new Blob([asrText.value],{type:'text/plain;charset=utf-8'}),'txt')}
 finally{title=name}
};
