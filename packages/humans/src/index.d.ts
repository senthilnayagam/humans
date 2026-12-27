import type { Bone, Group, Matrix4, Object3D, Vector3 } from 'three';
export type Point = Vector3 | readonly [number, number, number];
export type Quality = 'cinematic' | 'high' | 'standard' | 'lightweight' | 'distant';
export type Expression = 'neutral' | 'blink' | 'smile';
export interface Limits {
  animationHz?: number;
  boneUpdates?: number;
  density?: number;
  faces?: boolean;
  cloth?: boolean;
  physics?: boolean;
}
export interface HumanOptions {
  seed?: number;
  quality?: Quality;
  age?: number;
  height?: number;
  sex?: number;
  skin?: number;
  fat?: number;
  muscle?: number;
  breast?: number;
  hips?: number;
  shoulders?: number;
  belly?: number;
  outfit?: 'casual' | 'sport' | 'uniform';
  hair?: 'short' | 'buzz' | 'none';
  hairColor?: string;
  shirt?: string;
  pants?: string;
  portable?: boolean;
  textureResolution?: 0 | 64 | 128 | 256 | 512;
  limits?: Limits;
}
export type Spec = Readonly<Required<Omit<HumanOptions,'limits'>>>;
export interface Snapshot {
  version: 1;
  spec: Spec;
  state: 'sit' | 'idle' | 'walk' | 'run';
  position: number[];
  quaternion: number[];
  scale: number[];
  route: number[][];
  target?: number[];
  expression: Expression;
  phase: number;
  speed: number;
  time: number;
  elapsed: number;
}
export interface Human {
  readonly object: Group;
  readonly spec: Spec;
  readonly state: Snapshot['state'];
  readonly rig: { bones: Bone[]; bone(name: string): Bone | undefined };
  readonly limits: Limits;
  walkTo(point: Point): this;
  runTo(point: Point): this;
  followPath(points: Point[], options?: {run?: boolean}): this;
  sit(seat?: Object3D | Matrix4): this;
  stand(): this;
  lookAt(target: Point | Object3D | null): this;
  express(name: Expression): this;
  attach(bone: string, accessory: Object3D): () => void;
  update(seconds: number, camera?: Object3D): boolean;
  toJSON(): Snapshot;
  dispose(): void;
}
export interface CrowdOptions {
  count?: number;
  seed?: number;
  quality?: Quality | 'adaptive';
  behaviour?: 'waiting' | 'queue' | 'walking' | 'group' | 'seated' | 'entering' | 'leaving';
  spacing?: number;
  seats?: Object3D[];
  character?: HumanOptions;
  obstacles?: {center: Point, radius: number}[];
  destination?: Point;
  target?: Object3D | Point;
  limits?: Limits;
}
export interface Crowd {
  readonly object: Group;
  readonly people: Human[];
  update(seconds: number, camera?: Object3D): number;
  react(target: Object3D | Point | null, expression?: Expression): void;
  goTo(destination: Point, run?: boolean): void;
  dispose(): void;
}
export interface CharacterSystem {
  readonly size: number;
  readonly cached: number;
  createHuman: typeof createHuman;
  createCrowd: typeof createCrowd;
  update(seconds: number, camera?: Object3D): number;
  dispose(): void;
}
export const qualityLevels: Readonly<Record<Quality,number>>;
export function characterSpec(input?: HumanOptions): Spec;
export function createHuman(input?: HumanOptions): Promise<Human>;
export function createCrowd(options?: CrowdOptions): Promise<Crowd>;
export function createCharacterSystem(options?: {limits?: Limits, poolSize?: number}): CharacterSystem;
export function restoreHuman(data: Snapshot, options?: {seat?: Object3D, limits?: Limits}): Promise<Human>;
