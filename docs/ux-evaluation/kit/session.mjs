import {readFileSync, writeFileSync, mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const read = file => readFileSync(file, 'utf8')
const [mode, dir, version='original'] = process.argv.slice(2)
if(!['sme','original'].includes(version))throw Error('Invalid cohort')
if (!/^\/tmp\/c35(?:\.[a-zA-Z0-9]+)?$/.test(dir)) throw Error('Expected a private /tmp/c35.XXXXXX directory')
const write = (name, data) => writeFileSync(join(dir, name), data.replaceAll('/tmp/c35', dir), {flag:'wx'})
const profiles = (read(join(here, '../profiles.md'))+(version==='sme'?read(join(here,'../sme.md')):'')).split(/^## /m).slice(1)
const roles = profiles.flatMap(s => {
  const role = s.split('\n')[0].split(' · ')[1]
  return [...s.matchAll(/^\| +(\w\d[dm]) +\| +\*\*(.*?)\*\*\. (.*?) +\| +(.*?) +\|$/gm)]
    .map(([,id,name,description,task]) => ({id,role,name,description,task}))
})
const prompts = read(join(here, '../meta-prompt.md'))
const [intro, work, diagnostic, panel] = [...prompts.matchAll(/```text\n([\s\S]*?)\n```/g)].map(x=>x[1])
const lenses = [...prompts.split('## Separate design panel')[1].matchAll(/^\d\. (.+?), (.*)$/gm)].map(m=>m[1]+' | '+m[2])
if (roles.length!==(version==='sme'?50:35) || new Set(roles.map(x=>x.id)).size!==roles.length || lenses.length!==5 || !panel) throw Error('Check protocol format')

if (mode==='prepare') {
  for (const sub of ['in','out','log','shots','results']) mkdirSync(join(dir,sub), {mode:0o700})
  for (const name of ['client.js','run.cjs','walkthrough.spec.ts']) write(name, read(join(here,name+'.txt')))
  for (const {id,role,name,description,task} of roles) {
    write(id+'.brief','You are '+name+', '+role+'. '+description+'\n'+intro.replaceAll('SESSION',id))
    write(id+'.txt',work.replace('TASK',task))
  }
  write('diagnostic.txt',version==='sme'?diagnostic.replaceAll('reply m-follow','reply m-follow-draft m-follow').replaceAll('reply d-follow','reply d-follow-draft d-follow'):diagnostic)
  lenses.forEach((lens,i)=>{
    const id='Panel'+(i+1)+'d'
    write(id+'.brief',panel.replace('LENS',lens).replace('SESSION',id))
  })
} else if (mode==='collect') {
  const result = (id, part) => JSON.parse(read(join(dir,'results',id+'-'+part+'.json')))
  const people = roles.map(role=>{
    const {id}=role
    const trail = read(join(dir,'log',id.toLowerCase()+'.jsonl')).trim().split('\n')
      .map(line=>{const {action,label,path,scroll}=JSON.parse(line); return {action,label,path,scroll}})
    return {...role, first:result(id,'first'),trail,found:result(id,'found'),...result(id,'save'),report:result(id,'report')}
  })
  const design = lenses.map((lens,i)=>({lens,...result('Panel'+(i+1)+'d','report')}))
  console.log(JSON.stringify({people,design},null,2))
} else throw Error('Use prepare or collect')
