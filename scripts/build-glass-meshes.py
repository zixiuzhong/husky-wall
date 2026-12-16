"""Rebuild the three hollow, single-piece collectible bottles.

Run from the project with Node on PATH and Python with numpy, scipy,
scikit-image and fast-simplification. The checked-in meshes have no runtime
dependency on these tools. All dimensions use the wall's bottle-model units.
"""

import base64
import json
import math
import subprocess
from pathlib import Path

import fast_simplification
import numpy as np
from scipy import ndimage, sparse
from scipy.interpolate import CubicSpline, PchipInterpolator
from skimage.measure import marching_cubes

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public/labs/glass-mesh-data.js"
# Finest cavities are the mouth and the small valleys between raised keys.
RECIPES = {
    "octopus": ([-.91, -.86, -.91], [.91, .88, .91], .011, 4900),
    "writing": ([-.87, -.82, -.53], [.87, .97, .75], .009, 5900),
    "archive": ([-.75, -.95, -.37], [.65, .86, .37], .008, 4300),
}

def rounded_box(x, y, z, half, radius):
    qx, qy, qz = (np.abs(a) - b + radius for a, b in zip((x, y, z), half))
    outside = np.sqrt(np.maximum(qx, 0)**2 + np.maximum(qy, 0)**2 + np.maximum(qz, 0)**2)
    return outside + np.minimum(np.maximum(np.maximum(qx, qy), qz), 0) - radius

def ellipsoid(x, y, z, radii):
    """Distance estimate with correct zero set and unit gradient at the surface."""
    q = [a/r for a,r in zip((x,y,z),radii)]
    norm = np.sqrt(sum(a*a for a in q))
    if min(radii) == max(radii):
        return (norm-1)*radii[0]
    grad = np.sqrt(sum((a/r)**2 for a,r in zip(q,radii)))
    return (norm-1)*norm/np.maximum(grad, .0001)

def rounded_union(a, b, blend):
    h = np.maximum(blend - np.abs(a-b), 0) / blend
    return np.minimum(a, b) - h*h*blend*.25

def capsule(x, y, z, start, end, radius, tip=None):
    ab = np.subtract(end,start)
    dx,dy,dz = x-start[0],y-start[1],z-start[2]
    t = np.clip((dx*ab[0]+dy*ab[1]+dz*ab[2]) / np.dot(ab,ab),0,1)
    r = radius if tip is None else radius+(tip-radius)*t
    return np.sqrt((dx-ab[0]*t)**2 + (dy-ab[1]*t)**2 + (dz-ab[2]*t)**2) - r

def stroke(points, radii):
    def field(x,y,z):
        parts = (capsule(x,y,z,a,b,r,s) for a,b,r,s in zip(points,points[1:],radii,radii[1:]))
        result=next(parts)
        for part in parts:
            result=np.minimum(result,part)
        return result
    return field

class GlassVolume:
    def __init__(self, shape):
        lo,hi,self.step,_ = RECIPES[shape]
        self.axes = [np.arange(a,b+self.step,self.step,dtype=np.float32) for a,b in zip(lo,hi)]
        self.grid = np.ix_(*self.axes)
        self.origin = np.array([a[0] for a in self.axes])
        source = """
          import {bottleSections,innerSections,bottlePoint,turnSculpture} from './public/labs/bottle-model.js';
          const [shape,ys]=JSON.parse(process.argv[1]);
          const [c,,ns]=turnSculpture(shape,[1,0,0]),s=-ns;
          const aspectAndPower=ys.map(y=>{
            const [x,,z]=bottlePoint(shape,y,1,Math.PI/2);
            const [v,,w]=bottlePoint(shape,y,1,Math.PI/4);
            return [s*x+c*z,Math.log(c*v-s*w)/Math.log(Math.SQRT1_2)];
          });
          const probes=[];
          for(const glass of [0,.55,1]){
            const rows=innerSections(shape,glass);
            for(let j=1;j<rows.length;j++)for(const t of [.12,.55,.91]){
              const [a,ra]=rows[j-1],[b,rb]=rows[j],y=a+t*(b-a),r=ra+t*(rb-ra);
              for(let k=0;k<24;k++)probes.push(bottlePoint(shape,y,r,(k+.421)*Math.PI/12));
            }
          }
          console.log(JSON.stringify({probes,outer:bottleSections(shape),inner:innerSections(shape,0),
            yaw:Math.atan2(s,c),aspectAndPower}));
        """
        # Use the actual renderer's meridian and superellipse at every Y slice.
        data=json.loads(subprocess.check_output(["node","--input-type=module","-e",source,
            json.dumps([shape,self.axes[1].tolist()])],cwd=ROOT))
        self.yaw=data['yaw']
        self.air_probes=np.asarray(data['probes'])
        aspect,power=np.asarray(data['aspectAndPower'],dtype=np.float32).T
        self.aspect=aspect[None,:,None]
        self.power=power[None,:,None]
        self.outer=np.asarray(data['outer'])
        self.inner=np.asarray(data['inner'])
        self.field=self.chamber(self.outer, open_top=False)

    def chamber(self, profile, open_top):
        x,y,z=self.grid
        if open_top:
            radial_profile=np.interp(y.ravel(),profile[:,0],profile[:,1])
        else:
            spline=PchipInterpolator(profile[:,0],profile[:,1])
            radial_profile=spline(np.clip(y.ravel(),profile[0,0],profile[-1,0]))
        r=radial_profile.astype(np.float32)[None,:,None]
        e=2/self.power
        radial=(np.abs(x)**e + np.abs(z/self.aspect)**e)**(1/e)
        # Normalize the implicit field near the outer wall. This keeps a chosen
        # fillet radius consistent on the round crown, slab faces and shoulder.
        d=radial-r
        dx,dy,dz=np.gradient(d,self.step)
        distance=d/np.clip(np.sqrt(dx*dx+dy*dy+dz*dz),.85,8)
        # At the almost horizontal shoulder a first-order normal projection
        # alone underestimates distances far from the surface. Bound it by the
        # distance to the actual interface, keeping subvoxel zero crossings.
        inside=d<0
        outside_distance=ndimage.distance_transform_edt(~inside).astype(np.float32)*self.step
        inside_distance=ndimage.distance_transform_edt(inside).astype(np.float32)*self.step
        grid_distance=np.where(inside,-inside_distance+self.step*.5,outside_distance-self.step*.5)
        distance=np.clip(distance,grid_distance-self.step*.68,grid_distance+self.step*.68)
        if open_top:
            # Continue the same aperture past the lip, opening it to outside air.
            # A small allowance accommodates all published glass-thickness presets.
            cavity=np.maximum(distance-.014,profile[0,0]-.010-y)
            # Circular ground opening; keep even the lip's outward flare free
            # of glass across the entire palette of simulated wall thicknesses.
            throat=np.maximum(np.hypot(x,z)-np.max(profile[-3:,1])-.014,profile[-1,0]-.045-y)
            return rounded_union(cavity,throat,.005)
        return np.maximum.reduce([distance,np.broadcast_to(profile[0,0]-y,distance.shape),
                                  np.broadcast_to(y-profile[-1,0],distance.shape)])

    def add(self, lo, hi, primitive, blend, cut=False):
        # Only evaluate each sculpting tool near its blend zone. Clipping here
        # saves work, while all tools still form just one scalar volume.
        ranges=tuple(slice(np.searchsorted(axis,a-blend-.04),np.searchsorted(axis,b+blend+.04))
                     for axis,a,b in zip(self.axes,lo,hi))
        coords=np.ix_(*[axis[r] for axis,r in zip(self.axes,ranges)])
        target=self.field[ranges]
        tool=primitive(*coords)
        target[:]= -rounded_union(-target,tool,blend) if cut else rounded_union(target,tool,blend)

    def swept(self, points, radii, blend, cut=False):
        points=np.asarray(points);r=max(radii)
        self.add(points.min(axis=0)-r,points.max(axis=0)+r,stroke(points,radii),blend,cut)

    def bead(self, pos, radii, blend, cut=False):
        self.add(np.subtract(pos,radii),np.add(pos,radii),
            lambda x,y,z:ellipsoid(x-pos[0],y-pos[1],z-pos[2],radii),blend,cut)

def octopus(v):
    for arm in range(8):
        angle=2*math.pi*(arm+.28)/8
        sign = 1 if arm % 2 else -1
        lift=.029*math.sin(2.2*arm)
        size=[1.01,.945,.985,.965,1.015,.955,1,.95][arm]
        anchors = [
            [.235,-.211,0,.220], [.32,-.340,.010,.205], [.417,-.461,.019,.171],
            [.512,-.552,.029,.141], [.607,-.593+lift,.043,.118],
            [.694,-.563+lift,.072,.100], [.716,-.501+lift,.104,.089],
            [.682,-.461+lift,.142,.083], [.648,-.467+lift,.155,.079]]
        pts=[[r*size*math.cos(angle+sign*a),y,r*size*math.sin(angle+sign*a)] for r,y,a,_ in anchors]
        u=np.arange(len(pts)); t=np.linspace(0,u[-1],23)
        centers=CubicSpline(u,pts,axis=0,bc_type='natural')(t)
        radii=PchipInterpolator(u,[row[-1] for row in anchors])(t)
        # A broad saddle starts well inside the mantle, so there is no separate
        # tube cap or root seam. The free tip ends in a hemispherical lobe.
        v.swept(centers,radii,.185)
        if arm in (0,2,4):
            p=centers[14]
            n=np.array([math.cos(angle)*.32,.82,math.sin(angle)*.32+.32])
            n=n/np.linalg.norm(n)
            # A shallow dimple is cut from the glass, with one small fused raised rim.
            rim_pos=p+n*(radii[14]-.012)
            v.bead(rim_pos,[.048,.041,.048],.017)
            v.bead(rim_pos+n*.048,[.032,.033,.032],.008,cut=True)
    for side in [-1,1]:
        v.bead([side*.317,.10,.488],[.083,.077,.066],.053)
        v.bead([side*.327,.103,.555],[.029,.030,.025],.010,cut=True)

def typewriter(v):
    # The keyboard is an inclined, load-bearing front shoulder. Each round key
    # grows from it; as a body this is neither a tray nor a row of floating caps.
    cy,cz=-.128,.29
    s,c=.364,math.sqrt(1-.364**2)
    def deck(x,y,z):
        return rounded_box(x,(y-cy)*c+(z-cz)*s,(z-cz)*c-(y-cy)*s,[.64,.222,.397],.127)
    v.add([-.65,-.54,-.18],[.65,.23,.76],deck,.138)
    for row in range(3):
        count=[6,5,6][row]
        for col in range(count):
            x=(col-(count-1)/2)*.166
            z=.304+.118*row
            y=cy+(.222-s*(z-cz))/c
            v.bead([x,y+.030,z+.007],[.066,.065,.065],.034)
    z=.625;y=cy+(.222-s*(z-cz))/c
    v.swept([[-.242,y+.014,z],[.242,y+.014,z]],[.036,.036],.034)
    # Substantial side pylons fuse the carriage to the reservoir. The central
    # bridge sits behind the throat, leaving a clear through-opening.
    for side in [-1,1]:
        v.swept([[side*.48,-.17,-.15],[side*.50,.06,-.16],[side*.515,.255,-.187]],
                [.136,.111,.077],.092)
    v.swept([[-.574,.277,-.213],[.574,.277,-.213]],[.09,.09],.073)
    for side in [-1,1]:
        v.bead([side*.587,.281,-.21],[.076,.111,.106],.048)
    # The page is a thick, bowed glass crest. Its bottom curls into the roller
    # and its gently rolled top and broad fillets remain legible from the side.
    def glass_crest(x,y,z):
        t=np.clip((y-.21)/.55,0,1)
        center_z=-.199-.178*np.sin(t*math.pi*.77)+.048*t*t
        half_depth=.105-.049*t+.030*t**7
        return rounded_box(x,y-.49,z-center_z,[.421,.281,half_depth],np.minimum(.072,half_depth-.002))
    v.add([-.46,.18,-.54],[.46,.817,-.063],glass_crest,.105)
    for y,length in [(.681,.386),(.617,.282)]:
        t=(y-.21)/.55
        z=-.199-.178*math.sin(t*math.pi*.77)+.048*t*t + (.105-.049*t+.030*t**7)+.005
        v.swept([[-.293,y,z],[-.293+length,y,z]],[.016,.016],.007,cut=True)

def book(v):
    def page_block(x,y,z):
        # Page block and cover are cut from one volume. Width and height swell
        # continuously into the cover edge across the thickness of the book.
        t=np.clip((np.abs(z)-.145)/.080,0,1)
        lip=t*t*(3-2*t)
        return rounded_box(x-.002,y+.098,z,[.525+.035*lip,.724+.025*lip,.244],.066)
    v.add([-.56,-.86,-.26],[.57,.68,.26],page_block,.055)
    def spine(x,y,z):
        # A full round spine, thick front-to-back and slightly proud of both
        # covers. Two widely spaced, soft swells follow the barrel's curvature.
        swell=.008*np.exp(-((y+.557)/.051)**2)+.007*np.exp(-((y-.38)/.056)**2)
        rad=.246+swell
        q=np.hypot((x+.404)*.94,z*.814)-rad
        cap=np.abs(y+.099)-.752
        r=.076
        return np.hypot(np.maximum(q+r,0),np.maximum(cap+r,0))+np.minimum(np.maximum(q+r,cap+r),0)-r
    v.add([-.72,-.89,-.33],[-.11,.7,.33],spine,.151)
    # One shallow hinge is enough to read the book, including on a phone.
    v.swept([[-.268,-.69,.270],[-.268,.48,.270]],[.035,.035],.015,cut=True)
    # Continuous rounded open-ended engravings expose the fore-edge. Their
    # depth is limited so there are no separate paper planes or narrow strips.
    for z in [-.092,.059]:
        v.swept([[.536,-.725,z],[.536,.513,z],[.533,.568,z]], [.025,.025,.022],.008,cut=True)
        v.swept([[.188,.636,z],[.428,.636,z],[.503,.620,z]], [.019,.019,.019],.006,cut=True)

def validate(vertices, triangles):
    # A glass shell with an open mouth still has a closed glass/air interface:
    # its inner and outer walls meet around one rim. Every edge has two faces.
    directed=np.vstack([triangles[:,[0,1]],triangles[:,[1,2]],triangles[:,[2,0]]])
    undirected=np.sort(directed,axis=1)
    edges,counts=np.unique(undirected,axis=0,return_counts=True)
    if not np.all(counts==2):
        raise RuntimeError("Non-manifold edges: "+str(np.unique(counts,return_counts=True)))
    if len(np.unique(directed,axis=0)) != len(directed):
        raise RuntimeError("Inconsistent winding")
    graph=sparse.coo_matrix((np.ones(len(edges)),edges.T),shape=(len(vertices),len(vertices)))
    components=sparse.csgraph.connected_components(graph,directed=False,return_labels=False)
    if components!=1:
        raise RuntimeError(f"Expected one surface; found {components}")
    a,b,c=vertices[triangles].transpose(1,0,2)
    area=np.linalg.norm(np.cross(b-a,c-a),axis=1)
    if np.min(area)<1e-11:
        raise RuntimeError("Degenerate triangle")
    volume=np.einsum('ij,ij->i',a,np.cross(b,c)).sum()/6
    return volume

def refine_surfaces(vertices, faces, field, volume, shape):
    # QEM alone optimizes geometric distance, so a long triangle can span a
    # flat panel and its fillet and interpolate a bevel normal over the panel.
    # Split offending *shared* edges, project onto the original zero set, then
    # sample normals from the undeceimated field, including on the inside.
    gradient=np.gradient(field,volume.step)
    def samples(array, points):
        coords=(points-volume.origin).T/volume.step
        return ndimage.map_coordinates(array,coords,order=1,mode='nearest')
    def normal(points):
        n=np.column_stack([samples(g,points) for g in gradient])
        return n/np.maximum(np.linalg.norm(n,axis=1)[:,None],1e-9)
    def mesh_normals(vertices,faces):
        tri=vertices[faces]
        ns=np.cross(tri[:,1]-tri[:,0],tri[:,2]-tri[:,0])
        ns/=np.maximum(np.linalg.norm(ns,axis=1)[:,None],1e-13)
        result=np.zeros_like(vertices)
        for j in range(3):
            a=tri[:,(j+1)%3]-tri[:,j]; b=tri[:,(j+2)%3]-tri[:,j]
            angle=np.arctan2(np.linalg.norm(np.cross(a,b),axis=1),(a*b).sum(axis=1))
            np.add.at(result,faces[:,j],ns*angle[:,None])
        return result/np.maximum(np.linalg.norm(result,axis=1)[:,None],1e-12)
    def oriented_projection(points, basis):
        # A nearest projection can snap a bevel across the wall to the other
        # interface. Follow the outward crossing only, along the local mesh normal.
        u=np.linspace(-.031,.031,17)
        samples_along=np.column_stack([samples(field,points+basis*t) for t in u])
        crosses=(samples_along[:,:-1]<=0)&(samples_along[:,1:]>=0)
        offset=u[:-1]-(u[1]-u[0])*samples_along[:,:-1]/np.maximum(samples_along[:,1:]-samples_along[:,:-1],1e-8)
        nearest=np.where(crosses,np.abs(offset),np.inf).argmin(axis=1)
        distance=np.where(crosses.any(axis=1),offset[np.arange(len(points)),nearest],0)
        return points+basis*distance[:,None]
    for _ in range(4):
        patterns=np.stack([faces[:,[0,1]],faces[:,[1,2]],faces[:,[2,0]]],axis=1)
        edges,rev=np.unique(np.sort(patterns.reshape(-1,2),axis=1),axis=0,return_inverse=True)
        rev=rev.reshape(-1,3)
        lo,hi=vertices[edges[:,0]],vertices[edges[:,1]]
        length=np.linalg.norm(hi-lo,axis=1)
        mid=(lo+hi)/2
        n=normal(vertices)
        geometric=mesh_normals(vertices,faces)
        alignment=(n[edges[:,0]]*n[edges[:,1]]).sum(axis=1)
        error=np.abs(samples(field,mid))
        # Panels have long straight spans; the belly can retain longer arcs.
        hard_limit=.178 if shape=='octopus' else .121
        lip=(np.hypot(mid[:,0],mid[:,2])<.217)&(mid[:,1]>volume.outer[-1,0]-.098)
        split=(length>hard_limit)|((length>.071)&((alignment<.93)|(error>.0035)))|(lip&(length>.030))
        if not split.any():break
        mids=mid[split]
        basis=geometric[edges[split]].sum(axis=1)
        basis/=np.maximum(np.linalg.norm(basis,axis=1)[:,None],1e-12)
        mids=oriented_projection(mids,basis)
        mid_id=np.full(len(edges),-1)
        mid_id[split]=np.arange(len(mids))+len(vertices)
        vertices=np.concatenate([vertices,mids])
        out=[]
        for (a,b,c),(ab,bc,ca) in zip(faces,mid_id[rev]):
            corners=[a,b,c];cuts=[ab,bc,ca]
            count=sum(m>=0 for m in cuts)
            if count==0:out.append(corners)
            elif count==3:out.extend([[a,ab,ca],[ab,b,bc],[ca,bc,c],[ab,bc,ca]])
            else:
                # Rotate to the single split edge or the single unsplit edge.
                j=next(j for j,m in enumerate(cuts) if (m>=0)==(count==1))
                a,b,c=corners[j:]+corners[:j]
                ab,bc,ca=cuts[j:]+cuts[:j]
                if count==1:out.extend([[a,ab,c],[ab,b,c]])
                else:
                    out.append([c,ca,bc])
                    # Shorter diagonal avoids creating a new needle triangle.
                    if np.linalg.norm(vertices[a]-vertices[bc])<np.linalg.norm(vertices[b]-vertices[ca]):
                        out.extend([[a,b,bc],[a,bc,ca]])
                    else:out.extend([[a,b,ca],[b,bc,ca]])
        faces=np.asarray(out,dtype=np.int32)
    # Preserve the continuous field normals except on very sharp folds where a
    # voxel may sample the opposite interface. Those use the local fused fan.
    physical=normal(vertices);geometric=mesh_normals(vertices,faces)
    weight=np.clip(((physical*geometric).sum(axis=1)-.10)/.55,0,1)[:,None]
    normals=physical*weight+geometric*(1-weight)
    normals/=np.maximum(np.linalg.norm(normals,axis=1)[:,None],1e-12)
    return vertices,faces,normals

def triangulate(shape):
    v=GlassVolume(shape)
    {"octopus":octopus,"writing":typewriter,"archive":book}[shape](v)
    cavity=v.chamber(v.inner,open_top=True)
    # Preserve a printable wall around even the most rectangular liquid cavity.
    # Explicitly close this reinforcement at the lip before excavating the bore.
    reinforcement=np.maximum(cavity-.035,v.grid[1]-v.outer[-1,0])
    outer=rounded_union(v.field-.004,reinforcement,.008)
    field=-rounded_union(-outer,cavity,.009)
    field=ndimage.gaussian_filter(field,.43)
    # Air must run freely from above the lip through the hollow chamber.
    ix,iz=[np.abs(v.axes[j]).argmin() for j in [0,2]]
    inside=(v.axes[1]>v.inner[0,0]+.022)&(v.axes[1]<v.outer[-1,0]+.028)
    if np.min(field[ix,inside,iz])<0:raise RuntimeError("Blocked throat")
    def outside_frame(a):
        return min(a[0].min(),a[-1].min())
    if min(outside_frame(np.moveaxis(field,d,0)) for d in range(3))<0:
        raise RuntimeError("Clipped volume; extend sampling bounds")
    vertices,faces,_,_=marching_cubes(field,level=0,allow_degenerate=False)
    vertices=vertices*v.step+v.origin
    vertices,faces=fast_simplification.simplify(vertices,faces,target_count=RECIPES[shape][-1],agg=4)
    if validate(vertices,faces)<0:faces=faces[:,[0,2,1]]
    vertices,faces,normals=refine_surfaces(vertices.astype(np.float64),faces,field,v,shape)
    validate(vertices,faces)
    def turn(array):
        x,y,z=array.T
        c,s=math.cos(v.yaw),math.sin(v.yaw)
        return np.column_stack([c*x+s*z,y,c*z-s*x])
    return turn(vertices), turn(normals), faces, v.air_probes

def validate_air(vertices, triangles, probes):
    """Parity rays verify the actual encoded mesh against the renderer's liquid."""
    a,b,c=vertices[triangles].transpose(1,0,2)
    ab,ac=b-a,c-a
    direction=np.array([.8375,.2737,.4723])
    h=np.cross(direction,ac)
    det=(ab*h).sum(axis=1)
    inv=np.divide(1,det,out=np.zeros_like(det),where=np.abs(det)>1e-10)
    for p in probes:
        offset=p-a
        u=inv*(offset*h).sum(axis=1)
        cross=np.cross(offset,ab)
        v=inv*(cross*direction).sum(axis=1)
        t=inv*(cross*ac).sum(axis=1)
        if np.count_nonzero((u>=0)&(v>=0)&(u+v<=1)&(t>0))%2:
            raise RuntimeError(f"Liquid intersects the glass at {p}")

def encode(vertices,normals,faces,probes):
    # Spatially neighbouring triangles use nearby indices; delta-varints avoid
    # paying six bytes for every triangle on the way to the browser.
    q=np.clip(((vertices[faces].mean(axis=1)+1)*63.5).astype(np.int32),0,127)
    morton=np.zeros(len(faces),dtype=np.int32)
    for axis in range(3):
        for bit in range(7):
            morton |= ((q[:,axis]>>bit)&1) << (3*bit+axis)
    faces=faces[np.argsort(morton,kind='stable')]
    _,first=np.unique(faces.ravel(),return_index=True)
    order=faces.ravel()[np.sort(first)]
    inverse=np.empty(len(vertices),dtype=np.int32)
    inverse[order]=np.arange(len(order))
    idx=inverse[faces].ravel()
    pos=np.rint(vertices[order]*32760).astype(np.int32)
    # A nearly planar patch can have a sub-encoding-step triangle after QEM.
    # Snap those vertices to the immediately adjacent lattice point which best
    # preserves all neighbouring triangle orientations; never drop a shell face.
    local_faces=idx.reshape(-1,3)
    original=vertices[order][local_faces]
    ref=np.cross(original[:,1]-original[:,0],original[:,2]-original[:,0])
    ref/=np.maximum(np.linalg.norm(ref,axis=1)[:,None],1e-18)
    for _ in range(8):
        q=pos[local_faces].astype(np.float64)
        areas=np.cross(q[:,1]-q[:,0],q[:,2]-q[:,0])
        collapsed=np.flatnonzero(np.all(areas==0,axis=1))
        if not len(collapsed):break
        for f in collapsed:
            best=(-np.inf,None,None)
            for vertex in local_faces[f]:
                fan=np.flatnonzero(np.any(local_faces==vertex,axis=1))
                for delta in ((1,0,0),(-1,0,0),(0,1,0),(0,-1,0),(0,0,1),(0,0,-1)):
                    candidate=pos[local_faces[fan]].astype(np.float64)
                    candidate[local_faces[fan]==vertex]+=delta
                    cross=np.cross(candidate[:,1]-candidate[:,0],candidate[:,2]-candidate[:,0])
                    # Reject moves that reverse any adjacent face.
                    score=np.einsum('ij,ij->i',cross,ref[fan]).min()
                    if score>best[0]:best=(score,vertex,delta)
            if best[0]>0:pos[best[1]]+=best[2]
    pos=pos.astype('<i2')
    decoded_positions=pos.astype(np.float64)/32760
    validate(decoded_positions,local_faces)
    validate_air(decoded_positions,local_faces,probes)
    n=normals[order];unit=n/np.abs(n).sum(axis=1)[:,None]
    octa=unit[:,:2].copy()
    lower=unit[:,2]<0
    octa[lower]=(1-np.abs(octa[lower,::-1]))*np.where(octa[lower]<0,-1,1)
    octa=np.rint(octa*127).astype(np.int8)
    buf=bytearray(pos.T.tobytes()+octa.T.tobytes());prev=0
    for value in idx:
        delta=int(value)-prev;prev=int(value)
        value=(delta<<1)^(delta>>31)
        while value>=128:
            buf.append((value&127)|128)
            value>>=7
        buf.append(value)
    return [len(vertices),len(idx),base64.b64encode(buf).decode()]

if __name__=='__main__':
    entries={}
    for shape in RECIPES:
        pts,normals,faces,probes=triangulate(shape)
        entries[shape]=encode(pts,normals,faces,probes)
        print(f"{shape}: {len(pts)} vertices, {len(faces)} triangles, "+
              f"bounds {np.round(pts.min(axis=0),3)} to {np.round(pts.max(axis=0),3)}",flush=True)
    header="// Generated by scripts/build-glass-meshes.py. Quantized XYZ, octahedral normals, delta-varint triangles.\n"
    temp=OUT.with_suffix('.tmp')
    temp.write_text(header+'export const glassMeshData = {\n'+
                   ',\n'.join('  '+key+':'+json.dumps(value,separators=(',',':')) for key,value in entries.items())+'\n};\n')
    temp.replace(OUT)
