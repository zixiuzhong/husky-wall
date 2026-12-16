// This tag consists of ordinary wall strokes, so the practice artwork can be
// recolored, erased and drawn over with exactly the same tools as a new sketch.
function curve(start,segments) {
  const points=[start];
  let from=start;
  for (const [a,b,end] of segments) {
    for (let n=1;n<=14;n++) {
      const t=n/14, u=1-t;
      points.push([0,1].map(k=>Math.round(u*u*u*from[k]+3*u*u*t*a[k]+3*u*t*t*b[k]+t*t*t*end[k])));
    }
    from=end;
  }
  return points;
}

export function practiceTag() {
  const letters=[
    curve([225,391],[[[263,382],[287,360],[308,333]],[[280,420],[248,536],[233,619]],[[252,611],[274,595],[301,570]]]),
    curve([334,586],[[[351,510],[381,407],[398,325]],[[404,411],[410,511],[428,558]],[[462,465],[497,346],[534,280]],[[523,314],[509,378],[497,421]]]),
    curve([512,559],[[[537,464],[568,352],[597,272]]]),
    curve([664,290],[[[625,338],[592,387],[548,417]],[[589,424],[638,498],[699,531]],[[727,544],[748,523],[772,495]]])
  ];
  const sweep=curve([213,730],[[[359,618],[598,554],[749,591]],[[774,604],[748,635],[680,650]]]);
  const out=[];
  function mark(brush,color,width,points,flow=100,spread=100) {
    out.push({brush,color,width,points,flow,spread,seed:731+out.length*71});
  }
  for (const [dx,dy,color,nib,spread] of [
    [12,29,'#172537',31,105],[5,13,'#4ce0bc',30,100],[0,0,'#152433',30,92],
    [0,0,'#fb6a48',25,86],[0,-4,'#ff9a65',15,72]
  ]) {
    for (const pts of [...letters,sweep]) mark('skinny-cap',color,nib,pts.map(([x,y])=>[x+dx,y+dy]),94,spread);
  }
  mark('chisel','#fff0c5',6,curve([252,408],[[[261,405],[275,391],[282,382]]]));
  mark('chisel','#fff0c5',6,curve([372,442],[[[378,418],[384,396],[390,382]]]));
  mark('chisel','#fff0c5',6,curve([571,348],[[[576,328],[583,307],[590,299]]]));
  mark('chisel','#fff0c5',4,curve([400,635],[[[451,615],[492,603],[540,596]]]));
  // One loose asterisk and a cluster of spray flecks finish the practice tag.
  for (const points of [[[729,242],[753,289]],[[719,278],[765,250]],[[739,227],[743,299]]])
    mark('chisel','#173849',5,points);
  for (const [x,y,n] of [[175,522,8],[168,557,4],[188,549,3],[787,363,5],[803,337,3],[793,394,3]]) {
    mark('mop','#263b42',n,[[x,y]]);
  }
  return out;
}
