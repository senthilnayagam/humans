import gzip,glob,re,numpy as np
D='/tmp/mh/mpfb2/src/mpfb/data/'
NB=13380
def load():
    files=sorted(glob.glob(D+'targets/macrodetails/*.gz')+glob.glob(D+'targets/macrodetails/height/*.gz')+[f for f in glob.glob(D+'targets/breast/*.gz') if re.search('cup|firmness',f)])
    T={}
    for f in files:
        v=np.zeros((NB,3),np.float32);n=0
        for l in gzip.open(f,'rt'):
            p=l.split()
            if len(p)==4 and int(p[0])<NB: v[int(p[0])]=[float(x) for x in p[1:]];n+=1
        if n: T[f.split('/')[-1].replace('.target.gz','')]=v.ravel()*0.1
    return T
def tri(v):  # min/average/max style
    return {'min':max(0,1-v/0.5) if v<0.5 else 0,'average':v/0.5 if v<0.5 else (1-v)/0.5,'max':0 if v<0.5 else (v-0.5)/0.5}
def weights(gender,age,muscle,weight,height,cup,firm,race):
    G={'female':1-gender,'male':gender}
    if age<0.1875: A={'baby':1-age/0.1875,'child':age/0.1875,'young':0,'old':0}
    elif age<0.5: c=(0.5-age)/(0.5-0.1875); A={'baby':0,'child':c,'young':1-c,'old':0}
    else: y=(1-age)/0.5; A={'baby':0,'child':0,'young':y,'old':1-y}
    Mu={k+'muscle':v for k,v in tri(muscle).items()}; W={k+'weight':v for k,v in tri(weight).items()}
    Hh={'maxheight':max(0,height-0.5)*2,'minheight':max(0,0.5-height)*2}
    C={k+'cup':v for k,v in tri(cup).items()}; F={k+'firmness':v for k,v in tri(firm).items()}
    w={}
    for r,rv in race.items():
        for g,gv in G.items():
            for a,av in A.items(): w[f'{r}-{g}-{a}']=rv*gv*av
    for g,gv in G.items():
        for a,av in A.items():
            for m,mv in Mu.items():
                for ww,wv in W.items():
                    w[f'universal-{g}-{a}-{m}-{ww}']=gv*av*mv*wv
                    for h,hv in Hh.items(): w[f'{g}-{a}-{m}-{ww}-{h}']=gv*av*mv*wv*hv
                    if g=='female':
                        for c,cv in C.items():
                            for f,fv in F.items(): w[f'female-{a}-{m}-{ww}-{c}-{f}']=gv*av*mv*wv*cv*fv
    return w
