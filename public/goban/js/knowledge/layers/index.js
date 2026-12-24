/**
 * Registry of the judgement layers. A layer is `{ id, create(ctx) }`; `create` runs once per evaluator and
 * returns `{ width, names, fill(board, toMove, chains, out, stride, offset) }`. `fill` writes `width` numbers per
 * chain to `out[c * stride + offset + j]`, as a pure function of the position: deterministic, colour-symmetric,
 * without allocation. `ctx` holds the typed arrays of `createQuick` (see `layerCtx` in quick.js).
 * Kinds (`kind`, default 'chain'): 'chain' as above; 'point' (`fill(board, toMove, out, stride, offset)` writes `width` numbers per point to
 * `out[p * stride + offset + j]`, Black-positive, mixed into the owner of each empty point in the logit); 'term' (`fill(board, toMove, out, offset)` writes
 * `width` Black-positive numbers for the whole position, added to the logit of Black's win chance; `ctx.score`, `ctx.open`); 'prior' (move priors, see
 * engine/tree.js). Chain features are colour-invariant, point and term features change sign under a colour swap.
 * The switch `Lnn` in QUICK turns a layer on; the weights `LnnW` are fitted by tmp/goban-95/tools/layerfit.mjs.
 */
import { L03 } from './L03.js';
import { L04 } from './L04.js';
import { L05 } from './L05.js';
import { L06 } from './L06.js';
import { L07 } from './L07.js';
import { L08 } from './L08.js';
import { L09 } from './L09.js';
import { L10 } from './L10.js';
import { L11 } from './L11.js';
import { L12 } from './L12.js';
import { L13 } from './L13.js';
import { L14 } from './L14.js';
import { L15 } from './L15.js';
import { L16 } from './L16.js';
import { L17 } from './L17.js';
import { L18 } from './L18.js';
import { L19 } from './L19.js';
import { L20 } from './L20.js';
import { L21 } from './L21.js';
import { L22 } from './L22.js';
import { L23 } from './L23.js';
import { L24 } from './L24.js';
import { L25 } from './L25.js';
import { L26 } from './L26.js';
import { L27 } from './L27.js';
import { L28 } from './L28.js';
import { L29 } from './L29.js';
import { L30 } from './L30.js';

export const LAYERS = Object.freeze([L03, L04, L05, L06, L07, L08, L09, L10, L11, L12, L13, L14, L15, L16, L17, L18, L19, L20, L21, L22, L23, L24, L25, L26, L27, L28, L29, L30]);
