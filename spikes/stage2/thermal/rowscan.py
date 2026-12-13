"""SPIKE v0.2 thermal: rowscan.py file.png y x0 x1 step — print RGB along a row of a PNG (no Pillow); load() is reused
by the particle-size calibration (logs/retail-measurements.txt)."""
import sys, zlib, struct
def load(path):
    d=open(path,'rb').read(); i=8; idat=b''
    while i<len(d):
        n=struct.unpack('>I',d[i:i+4])[0]; t=d[i+4:i+8]; c=d[i+8:i+8+n]; i+=12+n
        if t==b'IHDR': w,h,bd,ct=struct.unpack('>IIBB',c[:10])
        elif t==b'IDAT': idat+=c
    raw=zlib.decompress(idat); bpp={2:3,6:4}[ct]; st=w*bpp; prev=bytearray(st); p=0; rows=[]
    for y in range(h):
        f=raw[p]; line=bytearray(raw[p+1:p+1+st]); p+=1+st
        for x in range(st):
            a=line[x-bpp] if x>=bpp else 0; b=prev[x]; cc=prev[x-bpp] if x>=bpp else 0
            if f==1: line[x]=(line[x]+a)&255
            elif f==2: line[x]=(line[x]+b)&255
            elif f==3: line[x]=(line[x]+(a+b)//2)&255
            elif f==4:
                pa=abs(b-cc); pb=abs(a-cc); pc=abs(a+b-2*cc); line[x]=(line[x]+(a if pa<=pb and pa<=pc else b if pb<=pc else cc))&255
        prev=line; rows.append(bytes(line))
    return w,h,bpp,rows
if __name__=="__main__":
    w,h,bpp,rows=load(sys.argv[1]); y=int(sys.argv[2]); x0,x1,step=int(sys.argv[3]),int(sys.argv[4]),int(sys.argv[5])
    print(' '.join(f"{x}:{rows[y][x*bpp]},{rows[y][x*bpp+1]},{rows[y][x*bpp+2]}" for x in range(x0,x1,step)))
