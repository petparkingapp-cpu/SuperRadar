'use strict';
const {createHash,timingSafeEqual}=require('node:crypto');
const {getApps,initializeApp,cert}=require('firebase-admin/app');
const {getFirestore}=require('firebase-admin/firestore');
const refs=[
  {
    "cadena": "Mercadona",
    "producto": "Roscón de Reyes Bombón",
    "id_producto": "off_1793695878867",
    "ancho": 800,
    "alto": 545,
    "bytes": 74168,
    "sha256_archivo": "ed702f2413fe5c5f89d19c687a052a91fb4da1ddb8df7e97f9b33f914df54d7c",
    "archivo": "mercadona-off_1793695878867.jpg"
  },
  {
    "cadena": "Lidl",
    "producto": "Turrón de chocolate con praliné de avellanas Favorina",
    "id_producto": "off_1796068577011",
    "ancho": 800,
    "alto": 447,
    "bytes": 73777,
    "sha256_archivo": "b497a7e50e6e2423cd16b38d60576691a425fa45fc960a3e948c2e539c3035ad",
    "archivo": "lidl-off_1796068577011.jpg"
  }
];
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
const sha=x=>createHash('sha256').update(x).digest('hex');
function verificar(ref,src){
  if(typeof src!=='string'||src.length!==4*Math.ceil(ref.bytes/3))return null;
  const b=Buffer.from(src,'base64');
  if(b.length!==ref.bytes||b.toString('base64')!==src||sha(b)!==ref.sha256_archivo)return null;
  const m=medidas(b);
  return m&&m.ancho===ref.ancho&&m.alto===ref.alto?b:null;
}
const limite=Date.parse('2027-01-03T23:00:00Z');
module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store');
  const fin=(n,estado,fotos=[])=>res.status(n).json({bloque:'34.153',modo:'PRUEBAS',estado,fotos});
  if(req.method!=='GET'||req.url.includes('?'))return fin(400,'PETICION_INVALIDA');
  const key=process.env.SR_CATALOGO_TOKEN, header=req.headers['x-sr-catalogo'];
  if(!/^[a-zA-Z0-9_-]{32,128}$/.test(key||''))return fin(503,'CONFIGURACION_INCOMPLETA');
  if(typeof header!=='string'||!timingSafeEqual(Buffer.from(sha(key)),Buffer.from(sha(header))))return fin(401,'ACCESO_DENEGADO');
  if(Date.now()>=limite)return fin(410,'PRUEBA_CADUCADA');
  try{
    const cred=JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT||'{}');
    if(cred.project_id!=='superradar-99064')return fin(503,'PROYECTO_INCORRECTO');
    const name='superradar-fotos-34153';
    const app=getApps().find(a=>a.name===name)||initializeApp({credential:cert(cred),projectId:cred.project_id},name);
    const col=getFirestore(app).collection('official_catalog_offers');
    const docs=await Promise.all(refs.map(r=>col.doc(r.id_producto).get()));
    const fotos=[];
    for(const [i,ref] of refs.entries()){
      const doc=docs[i],x=doc.data();
      if(!doc.exists||doc.id!==ref.id_producto||x?.chain!==ref.cadena||x?.title!==ref.producto)return fin(409,'FICHA_CAMBIADA');
      const p='data:image/jpeg;base64,';
      if(typeof x.imageUrl!=='string'||!x.imageUrl.startsWith(p))return fin(409,'FORMATO_INCORRECTO');
      const base64=x.imageUrl.slice(p.length);
      if(!verificar(ref,base64))return fin(409,'IMAGEN_CAMBIADA');
      fotos.push({id_producto:ref.id_producto,base64});
    }
    return fin(200,'FOTOS_PRUEBA',fotos);
  }catch{return fin(500,'ERROR_LECTURA')}
};
