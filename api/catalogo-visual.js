'use strict';
const {createHash,timingSafeEqual}=require('node:crypto');
const {getApps,initializeApp,cert}=require('firebase-admin/app');
const {getFirestore}=require('firebase-admin/firestore');
const hash=x=>createHash('sha256').update(x).digest();
const normal=x=>typeof x==='string'?x.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase().replace(/\s+/g,' '):'';
const nombres=new Set(['roscon bombon','roscon de reyes bombon']);
const cadenas=['Mercadona','Carrefour','Lidl','Aldi','DIA'];
const palabras=x=>normal(x).replace(/[^a-z0-9]+/g,' ').trim().split(' ');

// Inspección de cabeceras JPEG. No certifica el contenido visual.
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
module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store');
  // El flujo anterior envía GET sin parámetros.
  const params=new URL(req.url||'/', 'https://www.superradar.es').searchParams;
  const anterior=[...params].length===0;
  const emitir=(estado,datos={},http=200)=>res.status(http).json({
    bloque:anterior?'34.151':'34.152',modo:'PRUEBAS',accion:'SOLO_LECTURA',estado,...datos,
    disponibilidad:'SIN_CONFIRMAR',derechos_verificados:false,
    autorizado_para_transferir:false,autorizado_para_renderizar:false,
    autorizado_para_publicar:false,autorizado_para_enviar:false
  });
  if(req.method!=='GET')return emitir('METODO_INVALIDO',{},405);
  const secreto=process.env.SR_CATALOGO_TOKEN;
  if(!/^[a-zA-Z0-9_-]{32,128}$/.test(secreto||''))return emitir('FALTA_CONFIGURACION',{},503);
  const token=req.headers['x-sr-catalogo'];
  if(typeof token!=='string'||!timingSafeEqual(hash(secreto),hash(token)))return emitir('ACCESO_DENEGADO',{},401);
  const cadena=anterior?'Mercadona':cadenas.find(c=>normal(c)===normal(params.get('cadena')));
  const producto=anterior?'Roscón Bombón':params.get('producto');
  if(!anterior && ([...params].length!==2 || !cadena || !producto || producto.length>160 ||
    /[\x00-\x1f]/.test(producto)||palabras(producto).join('').length<2))
    return emitir('CONSULTA_INVALIDA',{},400);
  const objetivo=normal(producto);
  const alias=cadena==='Mercadona' && nombres.has(objetivo);
  const coincide=x=>x?.chain===cadena && (normal(x.title)===objetivo || (alias && nombres.has(normal(x.title))));
  try{
    const key=JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT||'{}');
    if(key.project_id!=='superradar-99064')return emitir('PROYECTO_INCORRECTO',{},503);
    const name='sr-catalogo-visual';
    const app=getApps().find(a=>a.name===name)||initializeApp({credential:cert(key),projectId:key.project_id},name);
    const c=getFirestore(app).collection('official_catalog_offers');
    const snap=await c.where('chain','==',cadena).select('chain','title').limit(301).get();
    if(snap.size>300)return emitir('CATALOGO_INCOMPLETO');
    const hits=snap.docs.filter(d=>coincide(d.data()));
    if(!anterior && hits.length!==1){
      // Las coincidencias parciales requieren revisión, incluso si solo hay una.
      const tokens=palabras(producto);
      const opciones=hits.length?hits:snap.docs.filter(d=>{
        const x=d.data(), w=palabras(x.title);
        return x.chain===cadena && tokens.every(t=>w.includes(t));
      });
      const estado=opciones.length>1?'COINCIDENCIA_AMBIGUA':opciones.length?'REVISAR_TITULO':'SIN_COINCIDENCIAS';
      return emitir(estado,{cadena,coincidencias:opciones.length,
        candidatos:opciones.slice(0,5).map(d=>({id_producto:d.id,producto:d.data().title.slice(0,160)}))});
    }
    if(hits.length!==1)return emitir(hits.length?'COINCIDENCIA_AMBIGUA':'SIN_COINCIDENCIAS',{coincidencias:hits.length});
    const doc=await hits[0].ref.get(), item=doc.data();
    if(!doc.exists||!coincide(item)||item.title!==hits[0].data().title)return emitir('FICHA_CAMBIADA');
    const ficha={id_producto:doc.id,producto:item.title,cadena:item.chain,coincidencias:1};
    const url=item.imageUrl;
    if(typeof url!=='string'||!url.trim())return emitir('SIN_IMAGEN',ficha);
    if(url.includes('images.unsplash.com/photo-1542838132-92c53300491e'))return emitir('IMAGEN_GENERICA',ficha);
    if(!url.startsWith('data:image/jpeg;base64,'))return emitir('FORMATO_O_URL_PENDIENTE',ficha);
    const base=url.slice(23),bytes=Buffer.from(base,'base64');
    const size=medidas(bytes);
    if(!size||bytes.toString('base64')!==base)return emitir('JPEG_INVALIDO',ficha);
    return emitir('IMAGEN_LOCALIZADA',{...ficha,...size,mime:'image/jpeg',bytes:bytes.length,
      sha256_archivo:hash(bytes).toString('hex'),sha256_data_url:hash(url).toString('hex')});
  }catch{return emitir('ERROR_LECTURA',{},500);}
};
