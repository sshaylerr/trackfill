// The page sweep's list (tools/sweep/sweep.cjs) as steps for run.sh: node tools/webkit/pages.cjs <finish> > steps.js; with "names" after the finish, just the names, for sheet.py
const fs = require('fs'), path = require('path'), src = fs.readFileSync(path.join(__dirname, '../sweep/sweep.cjs'), 'utf8'), a = src.indexOf('const S=['), b = src.indexOf('\n];', a);
const S = eval(src.slice(a + 8, b + 2)), [, , skin = 'deskdark', what] = process.argv;
if (what === 'names') console.log(['start', ...S.map(s => s[0])].join('\n'));
else console.log([`(()=>{WAKE.off=true;UI.pxSkin='${skin}';pxThemeApply();renderAll();MINI.clear();window.audition=()=>{};const g=document.querySelector('#gate');if(g)g.hidden=true;window.TXT=[];return 'ok'})()`,
  ...S.map(s => `(()=>{try{${s[1]}}catch(e){return 'ERR '+e.message}return ''})()`)].join('\n---\n'));
