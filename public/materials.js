import {WALLS} from './map.js';

const studies = {
  snell:['蓝绿色细织吸音布','https://library.northeastern.edu/administration/snell-library-renovation/'],
  ryder:['浅陶红平砖与细灰缝','https://news.northeastern.edu/2022/09/13/northeasterns-boston-campus-secrets/'],
  exp:['暖银色细拉丝钢面','https://www.payette.com/project/northeasternexp/'],
  isec:['香槟青铜色阳极铝','https://www.payette.com/project/northeasternisec/'],
  iv:['海绿色细砂烤漆','https://www.kswa.com/international-village-1'],
  'east-village':['蜂蜜砂色陶土','https://housing.northeastern.edu/east-village/'],
  'west-village':['浅赭色干压砖','https://rawnarch.com/projects/northeastern-abc.html'],
  'stetson-speare':['暖灰细骨料抹面','https://housing.northeastern.edu/stetson-hall-east/'],
  csc:['浅色直纹橡木','https://www.designlabarch.com/currystudentcenter'],
  engineering:['细骨料清水混凝土','https://coe.northeastern.edu/coe-research/research-facilities/'],
  richards:['老校区的象牙白砖','https://sah-archipedia.org/buildings/MA-01-FL7'],
  marino:['球场的蜜色枫木细纹','https://recreation.northeastern.edu/marino-recreation-center/'],
  ell:['Blackman 礼堂的莓红色短绒','https://eventvenues.sites.northeastern.edu/performance-spaces/'],
  shillman:['氧化青铜的细密斑驳','https://publicart.northeastern.edu/tours/sculptures-3d/'],
  dodge:['浅米色细孔石灰石','https://damore-mckim.northeastern.edu/explore/school-history/']
};
const catalogue = document.getElementById('materials');
for (const [id,[material,source]] of Object.entries(studies)) {
  const wall = WALLS.find(item=>item.id===id);
  const card = document.createElement('article');
  const wallLink = document.createElement('a');
  wallLink.className='sample';
  wallLink.href='/?review=material&wall='+encodeURIComponent(id);
  const photo = document.createElement('img');
  photo.src='/art/walls/'+id+'.webp';
  photo.alt=material;
  photo.loading = catalogue.children.length<3 ? 'eager' : 'lazy';
  photo.width=600; photo.height=364;
  const heading = document.createElement('h2');
  heading.textContent = wall.title;
  wallLink.append(photo,heading);
  const details=document.createElement('div');
  details.className='details';
  const description=document.createElement('span');
  description.textContent=material;
  const reference=document.createElement('a');
  reference.href=source;
  reference.textContent='地点参考';
  reference.setAttribute('aria-label',wall.building+' 地点参考');
  details.append(description,reference);
  card.append(wallLink,details);
  catalogue.append(card);
}
