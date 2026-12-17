import {readFileSync,writeFileSync} from 'node:fs'
import {score} from './score.mjs'
const read=path=>readFileSync(new URL('../runs/2026-12-17/'+path,import.meta.url),'utf8')
const baseline=score(JSON.parse(read('responses.json')),JSON.parse(read('findings.json')).audit)
const rounds=[baseline]
for(let i=1;i<=5;i++){
  const [meta,...lines]=read('hill-climb/round-'+i+'.jsonl').trim().split('\n').map(s=>JSON.parse(s))
  const people=lines.filter(x=>x.id)
  for(const p of people){
    const before=baseline.rows.find(b=>b.id===p.id)
    if(!before||p.task!==before.task||p.description!==before.description)throw Error('Unmatched variant '+p.id)
    p.trail=p.trail.filter((_,index)=>!meta.faults[p.id]?.includes(index))
  }
  rounds.push(score({people,design:lines.filter(x=>x.lens)},meta.audit))
}
const fmt=x=>Number((Math.round((x+1e-9)*10)/10).toFixed(1)).toFixed(1)
const base=g=>baseline.groups.find(x=>x.code===g.code)
const wins=r=>r.groups.filter(g=>g.total>base(g).max)
const floor=g=>Math.min(g.trust,g.motivation,g.pay)>=65
const measures=['total','clarity','privacy','value','trust','motivation','pay','desktop','mobile']
const labels=['Experience','Clarity','Understanding','First value','Trust','Register','Buy or refer','Desktop','Mobile']
const record=r=>[...measures.map(k=>fmt(r.all[k])),r.all.answers.full,r.all.rapid,r.all.exits,wins(r).map(g=>g.code).join(' ')||'None',r.groups.filter(floor).length]
const table=(head,rows)=>[head,head.map(()=>'---'),...rows].map(row=>'| '+row.join(' | ')+' |').join('\n')
const out=['# Score history','',
  'All figures are percentages except counts. Clear means a mean strictly above the original maximum. Floor counts profiles reaching 65% on trust, motivation and purchase or referral together. All comparisons use unrounded inputs.','',
  table(['Round',...labels,'Full','Fast','Stops','Clear','Floor'],rounds.map((r,i)=>[i,...record(r)]))]
for(const g of baseline.groups){
  const a=rounds.map(r=>r.groups.find(x=>x.code===g.code))
  out.push('','## '+g.role,'',
    table(['Round','Mean','Median','Min','Max',...labels.slice(1),'Full','Fast','Stops','Clear'],a.map((q,i)=>[i,...['total','median','min','max',...measures.slice(1)].map(k=>fmt(q[k])),q.answers.full||0,q.rapid,q.exits,q.total>g.max?'Yes':'No'])))
}
out.push('','## Every journey','','Each cell shows experience, unaided outcome and whether the participant stopped. Fast is a complete answer in two choices and one scroll or less. Details and reasons are in the corresponding round record.','',table(['ID','Name',...rounds.map((_,i)=>'R'+i)],baseline.rows.map(p=>[p.id,p.name,...rounds.map(r=>{const q=r.rows.find(x=>x.id===p.id);return fmt(q.total)+' '+(q.rapid?'fast':q.outcome)+(q.found.exit==='continue'?'':' (stop)')})])))
out.push('','## Design reviewers','','Independent of the 35 scores. Each pair is desktop then mobile.','',table(['Round',...baseline.panel.map(p=>p.lens.split(' | ')[0]),'Mean'],rounds.map((r,i)=>[i,...r.panel.map(p=>p.desktop+' / '+p.mobile),r.design.map(fmt).join(' / ')])))
console.log(out.join('\n'))

if(process.argv[2]){
 const body=readFileSync(new URL('./iterations.html',import.meta.url),'utf8')
 const payload=JSON.stringify(rounds).replaceAll('<','\\u003c')
 writeFileSync(process.argv[2],body.replace('/* DATA */',()=>payload))
}
