import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {outlineDoctor} from '../dist/outline-doctor.js';
import {outlinePath,traceOutlinePath} from '../dist/outline-path.js';
import {triangles} from '../dist/geometry.js';
const recipe=(outline,holes)=>({parts:[{id:'body',parts:[{id:'coat',shape:'extrude',outline,holes}]}]});
test('doctor marks a multi-conflict curve with exact authored command offsets',()=>{
 const path='M 0 0 Q 2 2 4 4 L 0 4 C 1 3 3 1 4 0 L 2 5 Z';
 const {report,svg}=outlineDoctor(recipe(path),'body/coat');
 assert.equal(report.ok,false);assert.ok(report.issueCount>=2);
 assert.equal(report.rings[0].commands[1].number,2);
 for(const c of report.rings[0].commands)assert.equal(path[c.start],c.letter);
 const directions=report.issues.flatMap(v=>v.edges??[]).flatMap(v=>report.rings[0].edges[v.edge].commandNumbers);
 assert.ok(directions.includes(2));assert.ok(directions.includes(4));assert.match(svg,/#c0372a/);
 assert.throws(()=>triangles({shape:'extrude',outline:path,depth:1}),/cross or touch/);
});
test('flattened path output is unchanged; merged straight commands retain provenance',()=>{
 const p='M 0 0 L 1 0 Q 1.5 0 2 0 L 3 0 L 3 3 L 0 3 Z';
 const t=traceOutlinePath(p);
 assert.deepEqual(t.points,outlinePath(p));assert.deepEqual(t.edgeCommands[0],[2,3,4]);
 assert.equal(outlineDoctor(recipe(p),'coat').report.ok,true);
});
test('doctor identifies hole-edge contact and uses geometry validator for outside holes',()=>{
 const o=[[0,0],[4,0],[4,4],[0,4]];
 const other=outlineDoctor(recipe(o,[[[3,1],[5,1],[5,2],[3,2]]]),'coat').report;
 assert.equal(other.ok,false);assert.ok(other.issues.some(x=>x.kind==='contour-contact'&&x.edges[1].field==='holes.0'));
 const out=outlineDoctor(recipe(o,[[[7,7],[8,7],[7,8]]]),'coat').report;
 assert.equal(out.ok,false);assert.match(out.issues[0].message,/strictly inside/);
});
test('fully collapsed XY data still returns a readable finite SVG; malformed paths report character location',()=>{
 const bad=outlineDoctor(recipe([[2,2],[2,2],[2,2]]),'coat');
 assert.equal(bad.report.ok,false);assert.ok(bad.report.issues.some(x=>x.kind==='repeat'));
 assert.doesNotMatch(bad.svg,/NaN|Infinity/);
 assert.throws(()=>outlineDoctor(recipe('M 0 0 Q 1 2'),'coat'),/at character/);
 assert.throws(()=>outlineDoctor(recipe([[0,0],[null,1],[2,2]]),'coat'),/finite XY points/);
});
test('doctor reports in the shared envelope and says what it did not check',()=>{
 const bad=outlineDoctor(recipe('M 0 0 Q 2 2 4 4 L 0 4 C 1 3 3 1 4 0 L 2 5 Z'),'body/coat').report;
 assert.equal(bad.ok,false);assert.ok(bad.checked.includes('triangulation'));
 assert.deepEqual(bad.unchecked.map(u=>u.area),['mesh-and-recipe','triangulation-cause']);
 const good=outlineDoctor(recipe('M 0 0 L 4 0 L 4 4 L 0 4 Z'),'coat').report;
 assert.equal(good.ok,true);assert.deepEqual(good.unchecked.map(u=>u.area),['mesh-and-recipe']);assert.deepEqual(good.warnings,[]);
});
