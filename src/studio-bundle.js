// Bundle the actual local editor for MCP Apps. There is one UI implementation to maintain.
import fs from 'node:fs';
import path from 'node:path';
export function buildStudio(repo) {
  const root=path.join(repo,'ui'), done=new Set(), modules=[];
  function visit(file) {
    if(done.has(file))return; done.add(file);
    let code=fs.readFileSync(path.join(root,file),'utf8');
    const imports=[];
    code=code.replace(/^import\s+\{([^}]+)\}\s+from\s+['"]\.\/([^'"]+)['"];?\s*$/gm,(_,names,dep)=>{visit(dep);imports.push(`const {${names}}=modules[${JSON.stringify(dep)}];`);return '';});
    if(/^import\s/m.test(code))throw new Error(`Unsupported editor import in ${file}`);
    const names=[]; code=code.replace(/\bexport\s+(const|let|function|class)\s+(\w+)/g,(_,kind,name)=>{names.push(name);return `${kind} ${name}`;});
    modules.push(`modules[${JSON.stringify(file)}]=(()=>{${imports.join('\n')}\n${code}\nreturn {${names.join(',')}};})();`);
  }
  visit('app.js');
  const js=`(()=>{const modules={};${modules.join('\n')}})();`.replace(/<\/script/gi,'<\\/script');
  const bridge=fs.readFileSync(path.join(root,'remote-bridge.js'),'utf8').replace(/<\/script/gi,'<\\/script');
  const css=fs.readFileSync(path.join(root,'style.css'),'utf8')+'\n'+fs.readFileSync(path.join(root,'remote.css'),'utf8');
  return fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/<link[^>]+(?:favicon|stylesheet)[^>]*>/g,'')
    .replace(/Claude/g,'ChatGPT').replace('</head>',`<style>${css}</style></head>`)
    .replace('<script type="module" src="/app.js"></script>',`<script>${bridge}</script><script>${js}</script>`);
}
