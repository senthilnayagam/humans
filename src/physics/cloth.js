export * from '../../packages/humans/src/physics/cloth.js';
import * as cloth from '../../packages/humans/src/physics/cloth.js';
import * as adapter from './drape.js';
export const makeSkirt = (ch, opts) => cloth.makeSkirt(ch, opts, adapter);
export const makeLongHair = (ch, opts) => cloth.makeLongHair(ch, opts, adapter);
