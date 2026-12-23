import { Canvas } from '@react-three/fiber';
import { useStore } from '../store';
import { toWorld } from '../coords';
import { CAR } from '../carIdentity';
import { CarBody } from './CarBody';
import { Systems } from './Systems';
import { Rig } from './Rig';
import { LabelProjector, TextSprite } from './labels';
import { onTap } from './gesture';

/** "driver side" or "passenger side", when the car says which side the driver sits on. */
const sideNote = (side: 'left' | 'right') => (CAR.driverSide ? (CAR.driverSide === side ? 'driver side' : 'passenger side') : undefined);

/** Fixed direction markers: the place mistakes happen is left/right, so it is always spelled out. */
function Markers() {
  const v = useStore((s) => s.data!.vehicle);
  const mid = (v.wheelbase + v.rearOverhang - v.frontOverhang) / 2;
  const side = v.width / 2 + 620;
  const marks: { at: [number, number, number]; main: string; sub?: string }[] = [
    { at: toWorld([-v.frontOverhang - 520, 0, 120]), main: 'FRONT' },
    { at: toWorld([v.wheelbase + v.rearOverhang + 520, 0, 120]), main: 'REAR' },
    { at: toWorld([mid, side, 160]), main: 'LEFT', sub: sideNote('left') },
    { at: toWorld([mid, -side, 160]), main: 'RIGHT', sub: sideNote('right') },
  ];
  const theme = useStore((s) => s.theme);
  const [ink, dim] = theme === 'dark' ? ['#f2f5f8', '#a3afbd'] : ['#10151b', '#4b5866'];
  return (
    <>
      {marks.map((m) => (
        <TextSprite key={m.main} position={m.at} main={m.main} sub={m.sub} color={ink} subColor={dim} />
      ))}
    </>
  );
}

function Ground() {
  const v = useStore((s) => s.data!.vehicle);
  const theme = useStore((s) => s.theme);
  const mid = ((v.wheelbase + v.rearOverhang - v.frontOverhang) / 2) * 0.001;
  const [a, b] = theme === 'dark' ? ['#2c3440', '#1a1f27'] : ['#b9c2cc', '#d5dbe2'];
  return <gridHelper key={theme} args={[9, 18, a, b]} position={[mid, 0, 0]} raycast={() => null} />;
}

export function Scene() {
  const data = useStore((s) => s.data);
  if (!data) return null;
  return (
    <Canvas
      camera={{ fov: 34, near: 0.05, far: 120, position: [-4, 2.6, 4.5] }}
      dpr={[1, 2]}
      gl={{ antialias: true, alpha: true }}
      onPointerMissed={(e) => {
        if (e.type === 'click') onTap(() => useStore.getState().select(null));
      }}
    >
      <ambientLight intensity={0.85} />
      <hemisphereLight args={['#ffffff', '#3a4250', 0.9]} />
      <directionalLight position={[-3, 6, 4]} intensity={1.6} />
      <directionalLight position={[5, 3, -4]} intensity={0.7} />
      <directionalLight position={[1, -5, 0]} intensity={0.9} />
      <Ground />
      <CarBody v={data.vehicle} />
      <Systems />
      <Markers />
      <LabelProjector />
      <Rig />
    </Canvas>
  );
}
