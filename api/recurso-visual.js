'use strict';
const {createHash,timingSafeEqual}=require('node:crypto');
const {getApps,initializeApp,cert}=require('firebase-admin/app');
const {getFirestore}=require('firebase-admin/firestore');
function medidas(b){
  if(b.length<16||b.readUInt16BE(0)!==0xffd8||b.readUInt16BE(b.length-2)!==0xffd9)return;
  let size;
  for(let i=2;i+4<b.length;){
    if(b[i++]!==255)return;
    while(b[i]===255)i++;
    const m=b[i++];
    if(i+2>b.length)return;
    const n=b.readUInt16BE(i);
    if(n<2||i+n>b.length-2)return;
    if([192,193,194].includes(m)){
      if(size||n<11||n!==8+3*b[i+7])return;
      const alto=b.readUInt16BE(i+3),ancho=b.readUInt16BE(i+5);
      if(!alto||!ancho)return;
      size={ancho,alto};
    }
    if(m===218)return n>=8&&i+n<b.length-2?size:undefined;
    i+=n;
  }
}
const sha=b=>createHash('sha256').update(b).digest('hex');
const idOK=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{1,160}$/.test(s);
const texto=s=>typeof s==='string'&&s.trim().length>0&&s.length<=200&&!/[\x00-\x1f]/.test(s);
const huella=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
function jpeg(s){
 if(typeof s!=='string'||!s.length||s.length>1398104)return;
 const b=Buffer.from(s,'base64'),m=medidas(b);
 if(b.toString('base64')!==s||!m||m.ancho*m.alto>25000000||!m.ancho||!m.alto)return;
 return {...m,bytes:b.length,sha256_archivo:sha(b),mime:'image/jpeg'};
}
module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','private, no-store');
 const send=(n,estado,extra={})=>res.status(n).json({bloque:'34.169',modo:'PRUEBAS',accion:'SOLO_LECTURA',estado,...extra});
 if(req.method!=='GET')return send(405,'METODO_INVALIDO');
 const t=process.env.SR_CATALOGO_TOKEN,h=req.headers['x-sr-catalogo'];
 if(!/^[a-zA-Z0-9_-]{32,128}$/.test(t||''))return send(503,'CONFIGURACION_INCOMPLETA');
 if(typeof h!=='string'||!timingSafeEqual(Buffer.from(sha(t)),Buffer.from(sha(h))))return send(401,'ACCESO_DENEGADO');
 try{
 const q=new URL(req.url,'https://www.superradar.es').searchParams,id=q.get('id_producto');
 if([...q].length!==1||!idOK(id))return send(400,'ID_INVALIDO');
 const esperada=req.headers['x-sr-huella'];if(!huella(esperada))return send(400,'FALTA_HUELLA');
 const key=JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT||'{}');
 if(key.project_id!=='superradar-99064')return send(503,'PROYECTO_INCORRECTO');
 const name='sr-recurso-visual';
 const app=getApps().find(a=>a.name===name)||initializeApp({credential:cert(key),projectId:key.project_id},name);
 const d=await getFirestore(app).collection('official_catalog_offers').doc(id).get();
 if(!d.exists||d.id!==id)return send(404,'SIN_FICHA');
 const x=d.data();
 if(!texto(x.title)||!texto(x.chain))return send(409,'FICHA_INCOMPLETA');
 const pref='data:image/jpeg;base64,';
 if(typeof x.imageUrl!=='string'||!x.imageUrl.startsWith(pref))return send(422,'SIN_JPEG_INCRUSTADO');
 const base64=x.imageUrl.slice(pref.length),m=jpeg(base64);
 if(!m)return send(422,'JPEG_INVALIDO');
 if(m.sha256_archivo!==esperada)return send(409,'FOTO_CAMBIADA');
 return send(200,'FOTO_LEIDA',{id_producto:id,producto:x.title,cadena:x.chain,categoria:texto(x.category)?x.category:null,...m,base64});
 }catch{return send(500,'ERROR_LECTURA')}
};
