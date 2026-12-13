import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {buildPublication} from '../../public/pathos-personal/publish-core.mjs';

export async function buildReader(){
  const root=new URL('../../public/pathos-personal/',import.meta.url);
  const names={
    html:'published-reader.txt',css:'published-reader.css',reader:'published-reader.js',
    parser:'markdown-it.min.js',parserLicense:'markdown-it.LICENSE.txt',fontLicense:'fonts/LICENSE.txt',
    format:'review-format.js',serif:'fonts/newsreader-latin.woff2',sans:'fonts/instrument-sans-latin.woff2'
  };
  const assets=Object.fromEntries(await Promise.all(Object.entries(names).map(async([key,name])=>[
    key,await readFile(new URL(name,root),name.endsWith('.woff2')?'base64':'utf8')
  ])));
  const marker={pathosPublishedSnapshot:true};
  const files=await buildPublication(marker,assets);
  const [before,after,...extra]=files.get('/index.html').split(JSON.stringify(marker));
  const csp=files.get('/_headers').match(/^  Content-Security-Policy: (.+)$/m)?.[1];
  if(!before||!after||extra.length||!csp)throw new Error('The publication reader template is invalid.');
  return {before,after,csp:csp+'; sandbox allow-scripts allow-popups'};
}

if(process.argv[1]&&new URL(import.meta.url).pathname.endsWith('/'+process.argv[1].split(/[\\/]/).at(-1))){
  const directory=new URL('./.generated/',import.meta.url);
  await mkdir(directory,{recursive:true});
  await writeFile(new URL('reader.mjs',directory),'export default '+JSON.stringify(await buildReader())+';\n');
}
