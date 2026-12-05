const worker = "\nimport {TtsSession} from './piper-tts-web.js';\nimport {Mp3Encoder} from './lamejs.js';\n\nfunction* segments(text){\n for(const paragraph of text.split(/\\n+/)){\n  let pending='';\n  for(const part of paragraph.match(/[^.!?…]+[.!?…]*\\s*|[.!?…]+/g)||[]){\n   if(pending.length+part.length>320 && pending.trim()){\n    yield pending.trim();pending='';\n   }\n   let rest=part.trim();\n   while(rest.length>320){\n    const space=rest.lastIndexOf(' ',320);\n    let end=space>60?space:320;\n    if(/[\\uD800-\\uDBFF]$/.test(rest.slice(0,end)))end--;\n    yield rest.slice(0,end).trim();rest=rest.slice(end).trim();\n   }\n   pending+=(pending?' ':'')+rest;\n  }\n  if(pending.trim())yield pending.trim();\n }\n}\n\n\nfunction pcmWav(samples,rate){\n const buffer=new ArrayBuffer(44+samples.length*2),view=new DataView(buffer);\n for(const [offset,id] of [[0,'RIFF'],[8,'WAVE'],[12,'fmt '],[36,'data']])\n  for(let i=0;i<4;i++)view.setUint8(offset+i,id.charCodeAt(i));\n view.setUint32(4,buffer.byteLength-8,true);view.setUint32(16,16,true);\n view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,rate,true);\n view.setUint32(28,rate*2,true);view.setUint16(32,2,true);view.setUint16(34,16,true);\n view.setUint32(40,samples.length*2,true);\n for(let i=0;i<samples.length;i++)view.setInt16(44+i*2,Math.min(32767,Math.max(-32768,samples[i]*32768)),true);\n return new Blob([buffer],{type:'audio/wav'});\n}\nasync function pivoSession(){\n const worker=new Worker('./pivo/worker.js',{type:'module'});\n function request(message,success){\n  return new Promise((resolve,reject)=>{\n   worker.onerror=()=>reject(Error('Não foi possível iniciar a voz brasileira.'));\n   worker.onmessage=({data})=>{\n    if(data.type==='status'){self.postMessage({status:data.text});return}\n    if(data.type==='error')reject(Error(data.message));else if(data.type===success)resolve(data);\n   };\n   worker.postMessage(message);\n  });\n }\n await request({type:'load'},'ready');\n return {predict:async text=>{\n  const {audio,sampleRate}=await request({type:'speak',id:1,text,voice:0,speed:1},'done');\n  return pcmWav(audio,sampleRate);\n }};\n}\n\nlet currentVoice, pendingEngine;\nself.onmessage=async ({data:{text,voice}})=>{\n try{\n  self.postMessage({status:'Preparando a voz local. No primeiro uso, aguarde o download.'});\n  if(voice!==currentVoice||!pendingEngine){\n   currentVoice=voice;\n   pendingEngine=(voice==='pt_BR-pivo-female'?pivoSession():TtsSession.create({voiceId:voice,progress:({loaded,total})=>{\n   if(total)self.postMessage({status:'Preparando o modelo… '+Math.min(100,Math.round(100*loaded/total))+'%'});\n   }})).catch(error=>{pendingEngine=null;throw error});\n  }\n  const engine=await pendingEngine;\n  const wav=[],mp3=[];\n  let header,rate,encoder,bytes=0,index=0;\n  for(const segment of segments(text)){\n   self.postMessage({status:'Gerando trecho '+(++index)+'…'});\n   const buffer=await (await engine.predict(segment)).arrayBuffer();\n   const view=new DataView(buffer),sampleRate=view.getUint32(24,true);\n   if(buffer.byteLength<=44||view.getUint16(22,true)!==1||view.getUint16(34,true)!==16||view.getUint32(40,true)!==buffer.byteLength-44)\n    throw Error('Formato de narração inválido.');\n   if(!header){\n    header=new DataView(buffer.slice(0,44));rate=sampleRate;\n    encoder=new Mp3Encoder(1,rate,96);\n   }\n   if(rate!==sampleRate)throw Error('A voz alterou a taxa de amostragem.');\n   const pcm=new Int16Array(buffer,44);\n   bytes+=pcm.byteLength;\n   if(bytes+44>300*1024*1024)throw Error('A narração atingiu 300 MB em WAV. Gere o roteiro em partes.');\n   wav.push(pcm);\n   for(let offset=0;offset<pcm.length;offset+=1152){\n    const block=encoder.encodeBuffer(pcm.subarray(offset,offset+1152));\n    if(block.length)mp3.push(block);\n   }\n  }\n  if(!header)throw Error('Digite o texto da narração.');\n  header.setUint32(4,bytes+36,true);header.setUint32(40,bytes,true);\n  mp3.push(encoder.flush());\n  self.postMessage({wav:new Blob([header.buffer,...wav],{type:'audio/wav'}),\n   mp3:new Blob(mp3,{type:'audio/mpeg'})});\n }catch(error){self.postMessage({error:error.message||String(error)})}\n};\n";
const root = "/app/audiolivro/voice/";
const cdn = "https://cdn.jsdelivr.net/npm/";
const piper = cdn + "@mintplex-labs/piper-tts-web@1.0.5/dist/";
const ort = cdn + "onnxruntime-web@1.22.0/dist/";
const phonemes = cdn + "@diffusionstudio/piper-wasm@1.0.0/build/";
const transformer = cdn+"@huggingface/transformers@3.7.2/dist/";
const asrWorker = "\nimport {env,pipeline} from './transformers.min.js';\nenv.allowLocalModels=false;\nenv.remoteHost=self.location.origin;\nenv.remotePathTemplate='/app/audiolivro/voice/stt-model/';\nenv.useBrowserCache=false;\nenv.backends.onnx.wasm.wasmPaths='/app/audiolivro/voice/';\nenv.backends.onnx.wasm.numThreads=1;\nlet loading;\nself.onmessage=async ({data:{samples,language}})=>{\n try{\n  loading??=pipeline('automatic-speech-recognition','Xenova/whisper-tiny',{\n   dtype:'q8',device:'wasm',\n   progress_callback(event){\n    if(event.status==='progress'&&Number.isFinite(event.progress))\n     self.postMessage({status:'Baixando modelo de transcrição · '+Math.round(event.progress)+'%'});\n   }\n  });\n  const transcribe=await loading;\n  self.postMessage({status:'Transcrevendo e pontuando…'});\n  const result=await transcribe(samples,{\n   task:'transcribe',...(language?{language}:{}),chunk_length_s:25,stride_length_s:5\n  });\n  self.postMessage({text:result.text.trim()});\n }catch(error){self.postMessage({error:error.message||String(error)})}\n};\n";
const assets = {
 "transformers.min.js":transformer+"transformers.min.js",
 "ort-wasm-simd-threaded.jsep.mjs":transformer+"ort-wasm-simd-threaded.jsep.mjs",
 "ort-wasm-simd-threaded.jsep.wasm":transformer+"ort-wasm-simd-threaded.jsep.wasm",
 "pdf.mjs":cdn+"pdfjs-dist@4.10.38/legacy/build/pdf.mjs",
 "pdf.worker.mjs":cdn+"pdfjs-dist@4.10.38/legacy/build/pdf.worker.mjs",
 "fflate.js":cdn+"fflate@0.8.2/esm/browser.js",
 "piper-tts-web.js":piper+"piper-tts-web.js",
 "piper-o91UDS6e.js":piper+"piper-o91UDS6e.js",
 "voices_static-D_OtJDHM.js":piper+"voices_static-D_OtJDHM.js",
 "ort.wasm.min.mjs":ort+"ort.wasm.min.mjs",
 "ort-wasm-simd-threaded.mjs":ort+"ort-wasm-simd-threaded.mjs",
 "ort-wasm-simd-threaded.wasm":ort+"ort-wasm-simd-threaded.wasm",
 "piper_phonemize.wasm":phonemes+"piper_phonemize.wasm",
 "piper_phonemize.data":phonemes+"piper_phonemize.data",
 "lamejs.js":cdn+"@breezystack/lamejs@1.2.7/dist/lamejs.js"
};
const models = new Set(Object.values({"pt_BR-faber-medium":"pt/pt_BR/faber/medium/pt_BR-faber-medium.onnx","en_US-ljspeech-high":"en/en_US/ljspeech/high/en_US-ljspeech-high.onnx","es_ES-davefx-medium":"es/es_ES/davefx/medium/es_ES-davefx-medium.onnx","ru_RU-dmitri-medium":"ru/ru_RU/dmitri/medium/ru_RU-dmitri-medium.onnx"}));
for(const model of ["pt/pt_BR/edresson/low/pt_BR-edresson-low","en/en_US/lessac/medium/en_US-lessac-medium","en/en_US/ryan/medium/en_US-ryan-medium","es/es_ES/mls_9972/low/es_ES-mls_9972-low","es/es_ES/mls_10246/low/es_ES-mls_10246-low","ru/ru_RU/irina/medium/ru_RU-irina-medium","ru/ru_RU/denis/medium/ru_RU-denis-medium"])models.add(model+".onnx");
const asrModels=new Set(["config.json","generation_config.json","preprocessor_config.json","tokenizer.json","tokenizer_config.json","onnx/encoder_model_quantized.onnx","onnx/decoder_model_merged_quantized.onnx"]);
const pivoRoot="https://huggingface.co/spaces/semfence/pivo-ptbr-demo/resolve/b17de0de52d8afdd4c57764dece2f8f6855e6589/";
const pivoFiles=new Set(["worker.js","tokens.js","assets/model.json","assets/encoder.onnx","assets/decoder.onnx","assets/conditioning.onnx","assets/vocoder_step.onnx","assets/dizione/engine.js","assets/dizione/g2p.js","assets/dizione/index.js","assets/dizione/normalize.js","assets/dizione/symbols.js","assets/dizione/data/lexicon.tsv","assets/dizione/data/open_table.json"]);
const mime = "application/javascript; charset=utf-8";
const headers = {
 "content-type":mime,
 "content-security-policy":"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'",
 "x-content-type-options":"nosniff"
};
async function localVoiceRoute(path){
 if(!path.startsWith(root))return null;
 const name=path.slice(root.length);
 if(name==="transcribe-worker.js")return new Response(asrWorker,{headers});
 if(name==="worker.js")return new Response(worker,{headers});
 const modelPath=name.startsWith("models/")?name.slice(7):null;
 const pdfResource=/^(?:cmaps\/[\w-]+\.bcmap|standard_fonts\/[\w.-]+\.(?:pfb|ttf))$/.test(name);
 const asrPath=name.startsWith("stt-model/")?name.slice(10):"";
 const pivoPath=name.startsWith("pivo/")?name.slice(5):"";
 const source=pivoFiles.has(pivoPath)?pivoRoot+pivoPath:asrModels.has(asrPath)?"https://huggingface.co/Xenova/whisper-tiny/resolve/5332fcc35e32a33b86612b9a57a89be7906102b1/"+asrPath:Object.hasOwn(assets,name)?assets[name]:pdfResource?cdn+"pdfjs-dist@4.10.38/"+name:
  modelPath&&models.has(modelPath.replace(/\.json$/,""))?
  "https://huggingface.co/diffusionstudio/piper-voices/resolve/main/"+modelPath:null;
 if(!source)return new Response("Recurso de voz inexistente",{status:404});
 try{
  const response=await fetch(source);
  if(!response.ok)return new Response("Recurso indisponível",{status:502});
  if(pivoPath==="worker.js"){
   const js=(await response.text())
    .replace("https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/ort.wasm.min.mjs","/app/audiolivro/voice/ort.wasm.min.mjs")
    .replace("https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/","/app/audiolivro/voice/");
   return new Response(js,{headers});
  }
  if(name==="piper-tts-web.js"){
   const js=(await response.text())
    .replace("https://huggingface.co/diffusionstudio/piper-voices/resolve/main","/app/audiolivro/voice/models")
    .replace('import("onnxruntime-web/wasm")','import("./ort.wasm.min.mjs")')
    .replace("https://cdnjs.cloudflare.com/ajax/libs/onnxruntime-web/1.18.0/","/app/audiolivro/voice/")
    .replace("https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize","/app/audiolivro/voice/piper_phonemize")
    .replace("ort.env.wasm.numThreads = navigator.hardwareConcurrency","ort.env.wasm.numThreads = 1");
   return new Response(js,{headers});
  }
  const outputHeaders={"content-type":name.endsWith(".wasm")?"application/wasm":/\.(m?js)$/.test(name)?mime:name.endsWith(".json")?"application/json":"application/octet-stream","x-content-type-options":"nosniff"};
  const bytes=response.headers.get("content-length");
  if(bytes&&!response.headers.get("content-encoding"))outputHeaders["content-length"]=bytes;
  return new Response(response.body,{headers:outputHeaders});
 }catch{return new Response("Falha ao carregar recurso de voz",{status:502})}
}
