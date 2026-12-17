import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { score } from './score.mjs'

const [, , dir, output] = process.argv
if(!dir) throw Error('Pass a run directory and optionally an output .html path')
const read = name => JSON.parse(readFileSync(join(dir, name+'.json'), 'utf8'))
const f = read('findings')
const s = score(read('responses'),f.audit)
const pct = n => (Math.round((n+1e-9)*10)/10).toFixed(1)+'%'
const fields = {clarity:'First screen',difference:'Difference',fit:'Role fit',find:'Findability',proof:'Proof',ease:'Ease',motivation:'Try it',privacy:'Understanding',value:'First value',desktop:'Desktop',mobile:'Mobile'}
const list = (items,render) => items.map(render).join('')
const esc = x => String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const people = new Map(s.rows.map(p=>[p.id,p]))
function links(ids, group=''){
  if(new Set(ids).size!==ids.length) throw Error('Duplicate theme member')
  return list(ids,id=>{
    if(!people.has(id)||!id.startsWith(group))throw Error('Invalid reference '+id)
    return '<a class="ref" href="#'+id+'">'+id+'</a>'
  })
}
const metrics = a => list(Object.entries(fields),([k,v])=>`<div class="measure"><span>${v}</span><progress max="100" value="${a[k]??a.report[k]}" aria-label="${v}"></progress><b>${pct(a[k]??a.report[k])}</b></div>`)
const stats = a => list([[pct(a.total),'Experience'],[pct(a.trust),'Work trust'],[a.rapid+'/'+a.n,'Rapid answers'],[pct(a.pay),'Buy or refer score']],([n,l])=>`<div><strong>${n}</strong>${l}</div>`)
const items = obj => '<dl>'+list(Object.entries(obj),([k,v])=>'<dt>'+esc(k)+'</dt><dd>'+esc(v)+'</dd>')+'</dl>'
function record(p){
  const {first:i,found:b,report:r}=p
  const trail=p.trail.slice(1).map(t=>(t.label||t.action)+' ('+t.path+')').join(' → ')
  return `<details id="${p.id}" class="person"><summary><span>${p.id} · ${esc(p.name)}</span> <span>${p.rapid?'Rapid':p.outcome} · ${pct(p.total)}</span></summary>
  <p>${esc(p.description)} ${p.id.endsWith('m')?'Mobile':'Desktop'} first.</p>
  <h4>First screen</h4>
  ${items({Recall:i.recall,Difference:i.difference,Fit:i.fit,Question:i.question,Intention:i.next,Stay:i.stay?'Yes':'No'})}
  <h4>Unaided task</h4>
  <p><b>${esc(p.task)}</b></p>
  ${items({Actions:trail||'None',Answer:b.answer,Source:b.source,Result:b.outcome+' · '+p.choices+' choices and '+p.scrolls+' scrolls',...(p.adjustment?{Adjudication:p.adjustment}:{}),Decision:b.exit+' · '+b.reason,Register:b.register,Demo:b.demo,Proof:b.proof})}
  <h4>Guided app review</h4>
  ${items({Prediction:p.prediction,Understanding:r.understanding,Desktop:r.desktopNote,Mobile:r.mobileNote,Use:r.use,Withhold:r.withhold,Condition:r.condition,Purchase:r.buy+' · '+r.commercial,Obstacle:r.biggest,Change:r.change,Risk:r.risk})}
  ${metrics(p)}${items({'Work trust':pct(r.trust),'Buy or refer':pct(r.pay)})}
  <a href="#group-${p.id[0]}">Back to profile ↑</a></details>`
}
const a=s.all
const ranking=list(s.groups,(g,i)=>`<tr><th scope="row"><a href="#group-${g.code}">${i+1}. ${esc(g.role)}</a></th><td>${pct(g.total)}</td><td>${pct(g.trust)}</td><td>${g.rapid}/5</td><td>${g.exits}/5</td></tr>`)
const themes=list(f.themes,t=>`<details><summary><span>${esc(t.title)}</span><span>${t.ids.length}/35</span></summary><small>${esc(t.stage)} · ${new Set(t.ids.map(x=>x[0])).size} profiles</small><p>${esc(t.note)}</p>${links(t.ids)}</details>`)
const groups=list(s.groups,g=>{
  const v=f.groups[g.code]
  return `<article id="group-${g.code}"><small>${esc(g.role)} · 5 variants</small><h2>${esc(v.title)}</h2>
  <p>${esc(v.summary)}</p><div class="stats">${stats(g)}</div>
  <p>Median ${pct(g.median)} · Range ${pct(g.min)} to ${pct(g.max)} · ${g.answers.full??0} complete · ${g.exits} stopped</p>
  ${list(v.themes,t=>`<div class="theme"><span><b>${t.ids.length}/5</b> ${esc(t.topic)}</span><span>${links(t.ids,g.code)}</span></div>`)}
  <p class="note"><b>Next test</b> &nbsp;${esc(v.test)}</p>
  <details><summary>Profile scores</summary>${metrics(g)}</details>
  ${list(s.rows.filter(p=>p.id.startsWith(g.code)),record)}
  <p><a href="#profiles">All profiles ↑</a></p></article>`
})
const panel=list(s.panel,p=>`<details><summary><span>${esc(p.lens.split(' | ')[0])}</span><span>${p.desktop}% / ${p.mobile}%</span></summary>
${items({Lens:p.lens.split(' | ')[1],Keep:p.keep,Distraction:p.distraction,Change:p.change,Evidence:p.evidence})}</details>`)
console.table(s.groups.map(g=>({profile:g.role,experience:pct(g.total),median:pct(g.median),trust:pct(g.trust),pay:pct(g.pay),rapid:g.rapid,exits:g.exits})))
console.log('Overall',pct(a.total),'Trust',pct(a.trust),'Rapid',a.rapid,'Design',s.design.map(pct))
if(output){
  const bird=readFileSync(new URL('../../../packages/ui/bird.svg',import.meta.url),'base64')
  const template=readFileSync(new URL('report.html',import.meta.url),'utf8')
  const slots={bird,date:esc(f.date),build:esc(f.build.slice(0,8)),headline:esc(f.headline),intro:esc(f.intro),scope:esc(f.scope),stats:stats(a),metrics:metrics(a),ranking,themes,groups,panel,
    result:esc(`${a.stay}/35 stayed initially. ${a.answers.full??0} complete, ${a.answers.partial??0} partial, ${a.answers.missing??0} missing and ${a.answers.wrong??0} wrong. ${a.exits}/35 stopped by the end of exploration. Register intent was ${a.register.yes??0} yes, ${a.register.maybe??0} maybe and ${a.register.no??0} no. Purchase decisions were ${a.buy.yes??0} yes, ${a.buy.maybe??0} maybe, ${a.buy.refer??0} referrals and ${a.buy.no??0} no.`),
    design:s.design.map(pct).join(' desktop · ')+' mobile'}
  writeFileSync(output,template.replace(/\{\{(\w+)\}\}/g,(_,k)=>slots[k]??''))
}
