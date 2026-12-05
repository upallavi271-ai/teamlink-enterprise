// The form page itself: one plain HTML page for a phone, no login, nothing loaded from elsewhere.
const F = require('./candidateFormFields');
const { PLACES, TOWNS } = require('./candidateFormPlaces');

const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const forScript = (v) => JSON.stringify(v).replace(/</g, '\\u003c');
const CSS = `*{box-sizing:border-box}body{margin:0;font:16px/1.45 system-ui,Segoe UI,Arial,sans-serif;background:#f2f4f7;color:#1d2530}main{max-width:620px;margin:0 auto;padding:14px}
h1{font-size:20px;margin:8px 0 2px}.card{background:#fff;border:1px solid #dde2e8;border-radius:10px;padding:14px;margin:12px 0}h2{font-size:16px;margin:0 0 8px}
label.f{display:block;margin:10px 0 4px;font-weight:600}input[type=text],input[type=tel],input[type=email],input[type=number],select,textarea{width:100%;padding:10px;border:1px solid #c3cad3;border-radius:8px;font:inherit;background:#fff;margin-bottom:4px}
.boxes{display:flex;flex-wrap:wrap;gap:8px}.boxes label{border:1px solid #c3cad3;border-radius:20px;padding:6px 12px;font-size:14px}summary{padding:8px 0;font-weight:600}
button{width:100%;padding:13px;border:0;border-radius:8px;font:600 16px system-ui;background:#0b6bcb;color:#fff;margin-top:10px}button.alt{background:#e7ebf0;color:#1d2530}
.err{color:#b00020;font-weight:600}pre{white-space:pre-wrap;word-break:break-word;font:inherit;margin:0}.hide{display:none!important}.small{font-size:13px;color:#5b6673}b.req{color:#b00020}`;

const page = (body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>TeamLink - your details</title><style>${CSS}</style></head><body><main><h1>TeamLink Consultants</h1>${body}</main></body></html>`;
const notice = (text) => page(`<div class="card"><p>${esc(text)}</p></div>`);

const boxes = (name, values, chosen) => `<div class="boxes">${values.map((v) => `<label><input type="checkbox" name="${name}" value="${esc(v)}"${(chosen || []).includes(v) ? ' checked' : ''}> ${esc(v)}</label>`).join('')}</div>`;
const req = ' <b class="req">*</b>';

const option = (v) => `<option value="${esc(v)}">${esc(v)}</option>`;

// runs in the candidate's browser (written without template strings)
const SCRIPT = `
var $=function(s){return document.querySelector(s)},all=function(s){return Array.prototype.slice.call(document.querySelectorAll(s))};
function picked(n){return all('input[name="'+n+'"]:checked').map(function(e){return e.value}).filter(function(v,i,a){return a.indexOf(v)===i})}
function docList(){var q=picked('qualifications').join(' '),l=['10th memo','Intermediate memo'];
[['B.Tech','B.Tech'],['M.Tech','M.Tech'],['B.Sc','B.Sc'],['M.Sc','M.Sc'],['MBA','MBA'],['MCA','MCA']].forEach(function(p){if(q.indexOf(p[0])>=0)l.push(p[1]+' PC',p[1]+' CMM',p[1]+' OD')});
if(q.indexOf('Ph.D')>=0)l.push('Ph.D certificate');if(q.indexOf('B.Ed')>=0)l.push('B.Ed certificate');l.push('Experience / relieving letters','None available now');return l}
var shown=false;
function refresh(){var q=picked('qualifications');all('[data-for]').forEach(function(e){e.classList.toggle('hide',q.indexOf(e.getAttribute('data-for'))<0)});
var kept=shown?picked('documents'):DOCS;shown=true;var box=$('#docs');box.textContent='';
docList().forEach(function(v){var l=document.createElement('label'),i=document.createElement('input');i.type='checkbox';i.name='documents';i.value=v;i.checked=kept.indexOf(v)>=0;l.appendChild(i);l.appendChild(document.createTextNode(' '+v));box.appendChild(l)})}
function el(tag,text){var e=document.createElement(tag);if(text)e.textContent=text;return e}
function tick(name,value,on,label){var l=el('label'),i=el('input');i.type='checkbox';i.name=name;i.value=value;i.checked=on;l.appendChild(i);l.appendChild(document.createTextNode(' '+(label||value)));return l}
function chosenBox(v){return all('#chosen input').filter(function(e){return e.value===v})[0]}
function choose(v,on){var c=chosenBox(v);if(on&&!c){var l=tick('preferred',v,true);l.firstChild.onchange=function(){l.remove();towns()};$('#chosen').appendChild(l)}if(!on&&c)c.parentNode.remove()}
function districts(){var d=$('#district'),list=PLACES[$('#state').value]||[];d.textContent='';d.appendChild(el('option','Choose district'));d.firstChild.value='';
list.forEach(function(x){var o=el('option',x[0]);o.value=x[0];d.appendChild(o)});$('#districtPick').classList.toggle('hide',!list.length);towns()}
function towns(){var box=$('#towns'),name=$('#district').value,row=(PLACES[$('#state').value]||[]).filter(function(x){return x[0]===name})[0];box.textContent='';$('#townPick').classList.toggle('hide',!row);if(!row)return;
row[1].map(function(t){return[t,t]}).concat([[name+' district','Anywhere in '+name+' district']]).forEach(function(p){var l=tick('town',p[0],!!chosenBox(p[0]),p[1]);l.firstChild.onchange=function(){choose(p[0],this.checked)};box.appendChild(l)})}
$('#state').onchange=districts;$('#district').onchange=towns;all('#chosen label').forEach(function(l){l.firstChild.onchange=function(){l.remove();towns()}});
function industry(){$('#ind').classList.toggle('hide',Number($('#teachingYears').value)>0)}
all('input[name=qualifications]').forEach(function(e){e.onchange=refresh});$('#teachingYears').oninput=industry;$('#currentLocation').setAttribute('list','cities');refresh();industry();
function data(){var d={};all('#f input[type=text],#f input[type=tel],#f input[type=email],#f input[type=number],#f select,#f textarea').forEach(function(e){if(e.name)d[e.name]=e.value.trim()});
['qualifications','btechBranches','mtechBranches','preferred','documents'].forEach(function(n){d[n]=picked(n)});d.salaryPer=picked('salaryPer')[0]||'';
var p=all('.rp'),r=all('.rr');d.references=all('.rn').map(function(e,i){return{name:e.value.trim(),phone:p[i].value.trim(),role:r[i].value.trim()}});return d}
function show(id){['f','check','done'].forEach(function(x){$('#'+x).classList.toggle('hide',x!==id)});window.scrollTo(0,0)}
function wrong(d){var m=[];if(!d.name)m.push('full name');if(!/^(91|0)?[6-9][0-9]{9}$/.test(d.contact.replace(/[^0-9]/g,'')))m.push('contact number (10 digits)');if(!/^[^ @]+@[^ @]+[.][^ @]{2,}$/.test(d.email))m.push('email ID');
if(!d.qualifications.length)m.push('qualification');if(!d.currentSalary)m.push('current salary (0 if none)');if(!d.expectedSalary)m.push('expected salary');if(!d.salaryPer)m.push('salary per month or per year');if(!d.documents.length)m.push('documents available');
var f=$('#resume').files[0];if(!f&&!HAS)m.push('resume');if(f&&!/[.](pdf|doc|docx)$/i.test(f.name))m.push('resume as PDF or Word');if(f&&f.size>10485760)m.push('resume under 10 MB');return m}
var NAMES={name:'Full name',contact:'Contact number',whatsapp:'WhatsApp number',personal:'Personal number',email:'Email ID',qualifications:'Qualification',qualificationOther:'Other qualification',btechBranches:'B.Tech branch',btechOther:'Other B.Tech branch',mtechBranches:'M.Tech branch',mtechOther:'Other M.Tech branch',teachingYears:'Teaching experience (years)',industryYears:'Other experience (years)',industryField:'Field',currentSalary:'Current salary',expectedSalary:'Expected salary',salaryPer:'Salary is per',currentLocation:'Current location',preferred:'Preferred locations',preferredOther:'Other preferred location',documents:'Documents available',notice:'Notice period',note:'Anything else'};
$('#f').onsubmit=function(ev){ev.preventDefault();var d=data(),m=wrong(d);if(m.length){$('#err').textContent='Please fill: '+m.join(', ');return}$('#err').textContent='';
var out=Object.keys(NAMES).map(function(k){var v=Array.isArray(d[k])?d[k].join(', '):d[k];return v?NAMES[k]+': '+v:''}).filter(Boolean);
d.references.forEach(function(r){if(r.name||r.phone)out.push('Friend: '+[r.name,r.phone,r.role].filter(Boolean).join(' / '))});
var f=$('#resume').files[0];out.push('Resume: '+(f?f.name:'already with us'));$('#sum').textContent=out.join(String.fromCharCode(10));show('check')};
$('#edit').onclick=function(){show('f')};
$('#yes').onclick=function(){var b=this;b.disabled=true;$('#err2').textContent='Saving...';var body=new FormData();body.append('data',JSON.stringify(data()));var f=$('#resume').files[0];if(f)body.append('resume',f);
fetch(location.pathname,{method:'POST',body:body}).then(function(r){return r.json().then(function(j){return{ok:r.ok,j:j}})}).then(function(x){if(!x.ok){b.disabled=false;$('#err2').textContent=x.j.error||'Could not save. Please try again.';return}
$('#msg').textContent='Your details are saved. We will contact you about suitable openings.'+(x.j.canEdit?' You can open this link again to edit once.':'');show('done')}).catch(function(){b.disabled=false;$('#err2').textContent='No connection. Please try again.'})};
`;

function form({ data: d = {}, jobPlaces = [], hasResume = '', editing = false }) {
  const text = (name, label, { type = 'text', must = false } = {}) => `<label class="f" for="${name}">${label}${must ? req : ''}</label><input id="${name}" name="${name}" type="${type}" value="${esc(d[name])}">`;
  const allCities = [...new Set([...jobPlaces, ...TOWNS])];
  const others = (d.preferred || []).filter((x) => !jobPlaces.includes(x));
  const friend = (i) => { const r = (d.references || [])[i] || {}; return `<label class="f">Friend ${i + 1}</label><input type="text" class="rn" placeholder="Name" value="${esc(r.name)}"><input type="tel" class="rp" placeholder="Mobile number" value="${esc(r.phone)}"><input type="text" class="rr" placeholder="Qualification / role" value="${esc(r.role)}">`; };
  return page(`<p class="small">${editing ? 'You can edit your details this one time. The newest details are kept.' : 'Fill your details. Fields marked * are required.'}</p>
<form id="f" novalidate>
<div class="card"><h2>About you</h2>${text('name', 'Full name', { must: true })}${text('contact', 'Contact number', { type: 'tel', must: true })}${text('whatsapp', 'WhatsApp number', { type: 'tel' })}${text('personal', 'Personal / alternate number', { type: 'tel' })}${text('email', 'Email ID', { type: 'email', must: true })}</div>
<div class="card"><h2>Qualification${req}</h2>${boxes('qualifications', F.QUALIFICATIONS, d.qualifications)}<div data-for="Other">${text('qualificationOther', 'Other qualification')}</div>
<div data-for="B.Tech / B.E"><label class="f">B.Tech / B.E branch</label>${boxes('btechBranches', F.BRANCHES, d.btechBranches)}${text('btechOther', 'Other B.Tech branch')}</div>
<div data-for="M.Tech / M.E"><label class="f">M.Tech / M.E branch</label>${boxes('mtechBranches', F.BRANCHES, d.mtechBranches)}${text('mtechOther', 'Other M.Tech branch')}</div></div>
<div class="card"><h2>Experience</h2>${text('teachingYears', 'Teaching experience in years (0 if none)', { type: 'number' })}<div id="ind">${text('industryYears', 'Industry / other experience in years', { type: 'number' })}${text('industryField', 'In which field')}</div></div>
<div class="card"><h2>Salary</h2>${text('currentSalary', 'Current salary (0 if none)', { must: true })}${text('expectedSalary', 'Expected salary', { must: true })}<label class="f">These figures are${req}</label><div class="boxes">${[['month', 'Per month'], ['year', 'Per year']].map(([v, l]) => `<label><input type="radio" name="salaryPer" value="${v}"${d.salaryPer === v ? ' checked' : ''}> ${l}</label>`).join('')}</div></div>
<div class="card"><h2>Location</h2>${text('currentLocation', 'Current location (city)')}<datalist id="cities">${allCities.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
<label class="f">Preferred locations</label>${jobPlaces.length ? `<p class="small">Where we have jobs now:</p>${boxes('preferred', jobPlaces, d.preferred)}` : ''}
<p class="small">Other places: choose the state, then the district, then tick the towns.</p><div class="boxes" id="chosen">${others.map((v) => `<label><input type="checkbox" name="preferred" value="${esc(v)}" checked> ${esc(v)}</label>`).join('')}</div>
<label class="f" for="state">State</label><select id="state"><option value="">Choose state</option>${F.STATES.map(option).join('')}</select>
<div id="districtPick" class="hide"><label class="f" for="district">District</label><select id="district"></select></div>
<div id="townPick" class="hide"><label class="f">City / town</label><div class="boxes" id="towns"></div></div>${text('preferredOther', 'Any other location')}</div>
<div class="card"><h2>Documents available with you${req}</h2><div class="boxes" id="docs"></div></div>
<div class="card"><h2>Notice period and resume</h2><label class="f" for="notice">Notice period</label><select id="notice" name="notice"><option value="">Choose</option>${F.NOTICE.map((n) => `<option${d.notice === n ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>
<label class="f" for="resume">Resume (PDF or Word, up to 10 MB)${req}</label><input id="resume" type="file" accept=".pdf,.doc,.docx">${hasResume ? `<p class="small">Already with us: ${esc(hasResume)}. Attach only to change it.</p>` : ''}</div>
<div class="card"><h2>Friends looking for a job? (optional)</h2><p class="small">Add them only if they agreed to be contacted.</p>${friend(0)}${friend(1)}<label class="f" for="note">Anything else</label><textarea id="note" name="note" rows="2">${esc(d.note)}</textarea></div>
<p id="err" class="err"></p><button type="submit">See my details</button></form>
<div id="check" class="card hide"><h2>Are these details correct?</h2><pre id="sum"></pre><p class="small">By continuing you agree that TeamLink may save these details and your resume and contact you about suitable jobs.</p><p id="err2" class="err"></p><button type="button" id="yes">Yes, continue with my profile</button><button type="button" id="edit" class="alt">Edit / add more details</button></div>
<div id="done" class="card hide"><p id="msg"></p></div>
<script>var HAS=${forScript(!!hasResume)},DOCS=${forScript(d.documents || [])},PLACES=${forScript(PLACES)};${SCRIPT}</script>`);
}

module.exports = { form, notice };
