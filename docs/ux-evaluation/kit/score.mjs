export const launchWeights=Object.freeze({O:20,I:20,E:15,A:10,P:8,F:8,G:7,H:6,U:4,J:2})
export function score({people,design},audit={},version='original') {
  const codes=version==='sme'?Object.keys(launchWeights):[...'PFEGOAJ']
  const weights={clarity:12,difference:8,fit:6,find:14,proof:10,ease:6,motivation:6,privacy:12,value:10,desktop:8,mobile:8}
  const check=(x,msg)=>{if(!x) throw Error(msg)}
  const valid=n=>Number.isInteger(n)&&n>=0&&n<=100
  const sum=a=>a.reduce((x,y)=>x+y,0)
  const mean=a=>sum(a)/a.length
  const freq=a=>Object.fromEntries([...new Set(a)].map(k=>[k,a.filter(v=>v===k).length]))
  const ids=new Set(people.map(x=>x.id))
  check(['sme','original'].includes(version)&&sum(Object.values(launchWeights))===100,'Invalid cohort')
  check(sum(Object.values(weights))===100 && ids.size===codes.length*5 && people.length===ids.size && design.length===5,'Incomplete run')
  for(const id of Object.keys(audit))check(ids.has(id)&&audit[id].reason,'Invalid adjudication')
  const rows=people.map(p=>{
    const {id,trail,report:r,first,found}=p
    const outcome=audit[id]?.outcome??found.outcome
    const points={full:100,partial:50,missing:0,wrong:0}[outcome]
    check(codes.includes(id[0])&&/^[A-Z][1-5][dm]$/.test(id)&&trail[0].action==='start'&&trail.length<=6&&points!==undefined,id)
    check(['yes','maybe','no','refer'].includes(r.buy)&&['yes','maybe','no'].includes(found.register)&&['continue','explore','first'].includes(found.exit),id)
    check(typeof first.stay==='boolean'&&first.stay===(found.exit!=='first'),id)
    for(const [obj,keys] of [[first,'recall difference fit question next'],[found,'answer source reason demo proof'],[p,'prediction'],[r,'understanding desktopNote mobileNote use withhold condition commercial biggest change risk']])
      for(const k of keys.split(' '))check(typeof obj[k]==='string'&&obj[k].trim(),id+' '+k)
    const actions=trail.slice(1)
    check(actions.every(t=>/^(click \d+ \d+|down|up|end|back|esc)$/.test(t.action)),id)
    const scrolls=actions.filter(t=>['down','up','end'].includes(t.action)).length
    const choices=actions.length-scrolls
    const find=first.stay?Math.max(0,points-10*Math.max(0,choices-2)-5*scrolls):0
    const rapid=first.stay&&outcome==='full'&&choices<=2&&scrolls<=1
    const metrics={...r,find}
    for (const k of [...Object.keys(weights),'trust','pay']) check(valid(metrics[k]),id+' '+k)
    const total=sum(Object.entries(weights).map(([k,w])=>metrics[k]*w))/100
    const click=actions.find(t=>t.action.startsWith('click'))
    return {...p,outcome,scrolls,choices,find,rapid,total,click:click?.label||click?.action||'None',adjustment:audit[id]?.reason}
  })
  function stats(a) {
    const n=a.length, avg=k=>mean(a.map(x=>x[k]??x.report[k]))
    const totals=a.map(p=>p.total).sort((a,b)=>a-b)
    const median=(totals[Math.floor(n/2)]+totals[Math.floor((n-1)/2)])/2
    return {n,...Object.fromEntries([...Object.keys(weights),'total','trust','pay'].map(k=>[k,avg(k)])),median,min:totals[0],max:totals[n-1],
      rapid:a.filter(p=>p.rapid).length,stay:a.filter(p=>p.first.stay).length,
      exits:a.filter(p=>p.found.exit!=='continue').length,register:freq(a.map(p=>p.found.register)),
      buy:freq(a.map(p=>p.report.buy)),answers:freq(a.map(p=>p.outcome)),clicks:freq(a.map(p=>p.click))}
  }
  const groups=codes.map(code=>{
    const a=rows.filter(p=>p.id.startsWith(code))
    check(new Set(a.map(p=>p.id[1])).size===5,code)
    return {code,role:a[0].role,...stats(a)}
  }).sort((a,b)=>a.total-b.total||a.find-b.find||a.code.localeCompare(b.code))
  const split=['d','m'].map(d=>stats(rows.filter(p=>p.id.endsWith(d))))
  for(const p of design)check(valid(p.desktop)&&valid(p.mobile)&&p.evidence&&p.change&&p.keep&&p.distraction,'Incomplete panel')
  const result={weights,rows,groups,split,all:stats(rows),panel:design,design:['desktop','mobile'].map(k=>mean(design.map(p=>p[k])))}
  if(version==='sme'){
    result.original=stats(rows.filter(p=>'PFEGOAJ'.includes(p.id[0])))
    result.launch=Object.fromEntries([...Object.keys(weights),'total','trust','pay'].map(k=>[
      k,sum(groups.map(g=>launchWeights[g.code]*g[k]))/100
    ]))
  }
  return result
}
