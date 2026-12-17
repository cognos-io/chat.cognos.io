import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {score} from './score.mjs'

const read = file => JSON.parse(readFileSync(new URL('../runs/2026-12-17/'+file+'.json', import.meta.url),'utf8'))
const data = read('responses')
const { audit } = read('findings')

test('baseline averages unrounded inputs with equal profile weights',()=>{
  const s=score(data,audit)
  assert.equal(s.all.total.toFixed(1),'69.8')
  assert.equal(s.all.trust.toFixed(1),'43.3')
  assert.deepEqual(s.all.answers,{full:11,partial:21,missing:3})
  assert.equal(s.all.rapid,7)
  assert.equal(s.groups.map(g=>g.code).join(''),'AJPFGOE')
  assert.ok(Math.abs(s.groups.reduce((n,g)=>n+g.total,0)/7-s.all.total)<1e-9)
  assert.equal(score(data).all.rapid,8)
  assert.deepEqual(s.design,[81.4,76.8])
})
test('two choices and one scroll are rapid only if complete',()=>{
  const {rows}=score(data,audit)
  const get=id=>rows.find(p=>p.id===id)
  assert.equal(get('O1d').found.outcome,'full')
  assert.equal(get('O1d').find,45)
  assert.equal(get('O1d').rapid,false)
  assert.equal(get('E5d').find,95)
  assert.equal(get('E5d').rapid,true)
  assert.equal(get('P5d').find,85)
  assert.equal(get('P5d').rapid,false)
  assert.equal(get('A3m').find,0)
})
test('first-screen exits score zero and decisions stay separate',()=>{
  const d=structuredClone(data)
  const p=d.people[0]
  p.first.stay=false
  p.found.exit='first'
  p.found.outcome='full'
  p.trail=p.trail.slice(0,1)
  const s=score(d)
  assert.equal(s.rows[0].find,0)
  assert.equal(s.rows[0].rapid,false)
  p.report.pay=p.report.trust=d.design[0].desktop=100
  assert.equal(score(d).all.total,s.all.total)
})
test('incomplete, duplicate, invalid and out-of-budget records fail closed',()=>{
  for (const alter of [
    d=>d.people.pop(),d=>d.people[1]=d.people[0],
    d=>d.people[0].report.mobile=101,d=>delete d.people[1].first.question,
    d=>d.people[0].trail.push({action:'down'}),d=>d.design.pop()
  ]){
    const d=structuredClone(data)
    alter(d)
    assert.throws(()=>score(d))
  }
})

test('SME launch weights change only the aggregate and require all ten complete groups',()=>{
  const d=structuredClone(data)
  for (const code of 'IHU') for(const row of data.people.slice(0,5))
    d.people.push({...row,id:code+row.id.slice(1),report:{...row.report,trust:code==='I'?100:0}})
  for(const row of d.people.slice(0,35))row.report.trust=0
  assert.throws(()=>score(d))
  const s=score(d,{},'sme')
  assert.equal(s.launch.trust,20)
  assert.equal(s.all.trust,10)
  assert.equal(s.groups.length,10)
  assert.equal(s.rows[0].total,score(data).rows[0].total)
  assert.equal(s.original.n,35)
  d.people.pop()
  assert.throws(()=>score(d,{},'sme'))
  assert.throws(()=>score(data,{},'unknown'))
})
