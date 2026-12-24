import { compile } from '../patterns.js';

// Invincible, printed pp.78–81 (Game Ten), p.85 (Game Eleven).
// Hand-selected fragments of the position BEFORE the indicated move.
// X mover, O opponent, L opponent's last move, # board edge, ? irrelevant.
// Negative entries are alternatives criticized in the notes. Values are
// logit nudges, deliberately smaller for strategic readings than forced replies.
const entries = [
  [10,23, .10, 'diagonal-move', 'X../.*L/.X.', 'Answer the attachment from the supported side.'],
  [10,24, .12, 'second-line-crawl', 'O...#/?LX.#/?O*.#/?...#', 'Bend around the block while the edge is open.'],
  [10,25, .10, 'hane', '..X?/.*OX/..O?', 'Turn around the pair before blocking the side.'],
  [10,26, .10, 'hane-at-the-head-of-two-stones', 'OX/OX/*./..', 'Turn at the head of the parallel chains.'],
  [10,28, .18, 'cut', '.X./O*L/.OX', 'Cut between the two opposing stones after the block.'],
  [10,29, .13, 'extend-from-crosscut', '#####/....#/?...#/?O*.#/?LX.#', 'Offer the edge stone to force a reply.'],
  [10,32, .09, 'good-shape-stretch', 'LX./.*./.../.X.', 'Extend from contact toward support on the same line.'],
  [10,34, .14, 'connect', '.OX/.*X/..L', 'Reinforce the bend after the contact play.'],
  [10,35, .14, 'hane', 'OX./O*X/X..', 'Press between the two fronts with support on the flank.'],
  [10,37, .13, 'solid-connection', '.../LX*/XOX', 'Reinforce the stone next to the last play before taking the corner.'],
  [10,40, .08, 'break-out-of-encirclement', '.XX/.*O/...', 'Extend around the opposing stone toward open space.'],
  [10,41, .09, 'stones-walking', '.XX/.*O/..L', 'Turn against the push to keep pressure on the side.'],
  [10,50, .12, 'stones-walking', 'XX./*OO/...', 'Strengthen the bend instead of taking distant territory.'],
  [10,55, .11, 'extend', '..L./X.*X/....', 'Answer contact by extending toward the distant stone.'],
  [10,59, .10, 'attachment', 'OX./.L./.*./.../###', 'Block the descent while there is room along the edge.'],
  [10,61, .11, 'extend', '#.../#.*X/#.OX', 'Reinforce the side before fighting nearby.'],
  [10,63, .16, 'hane', '#.LX??/#.*.??/#..O??/#.....','Answer toward the open side of the attachment.'],
  [10,64, .15, 'cut', 'XO.O/L*../.X..', 'Join the invading stone after the flank block.'],
  [10,66, .10, 'wedge', '.../O*O/X..', 'Wedge between the stones with a diagonal ally.'],
  [10,69, .14, 'cut', '.../O*X/XL./XOX', 'Extend across the head of the last push.'],
  [10,70, .12, 'atari', '#..../#.*XL/#.OOX', 'Hold the outside before the opponent turns.'],
  [10,71, .18, 'capture', '#.XX/#*OX/#.XO', 'Close the gap on the first line between supporting stones.'],
  [10,72, .15, 'push', 'OO./X*./XO.', 'Push out to create a cutting point.'],
  [10,72,-.16, 'hane', 'OXO/X.*/X..', 'Avoid the low continuation that lets the opponent strengthen.'],
  [10,78, .09, 'hane', '..X./X.../L*../....', 'Answer on the inside to keep the opponent from pushing through.'],
  [10,78,-.11, 'hane', '#..X/#.*L/#.../#.../#.XX', 'An outside answer can leave a push through the middle.'],
  [10,80, .11, 'direction-of-attack', '#..../#.*X./#..OX/#..L.', 'Protect the edge against a turn around the head.'],
  [11,58,-.12, 'attachment', '...O/L*../..../XX..', 'Chasing the last stone can lose a tempo in the race.'],
  [11,59, .19, 'stones-walking', 'O../.*O/.XX', 'Extend into the race while leaning on the opposing pair.'],
  [11,65, .15, 'connect', '.L./X*X/...', 'Close the gap behind the last opposing move.'],
  [11,69, .18, 'cut', 'XOO/L*X/X.X', 'Join the cutting stones before the surrounding chains close in.'],
  [10,52, .07, 'one-space-jump', '...?/.*../...L/XX..', 'Build support behind the pair rather than taking the distant side.'],
  [10,53, .07, 'large-knights-move', 'X?????/??????/??????/??????/?*...L/?...??/?...O?/X?????', 'Reinforce the framework while approaching the opposing extension.'],
  [11,81, .10, 'attachment', '#.XX/#.../#*OO/#.../#.XX', 'Approach from the first line to take an outside liberty.'],
];

function prepare([game, move, weight, concept, diagram, reason], index) {
  const rows = diagram.split('/');
  const pattern = compile(rows, true);
  const orientations = pattern.orientations.map(points => {
    const required = points.filter(c => c.sym !== '?' && (c.dx || c.dy));
    return { required, last: points.find(c => c.sym === 'L') };
  });
  return { id: index + 3, game, move, weight, concept, diagram, reason, orientations };
}
export const SHAPES = entries.map(prepare);

export function matches(shape, board, side, p, size, last) {
  if (board[p] !== 0) return false;
  const x = p % size, y = (p - x) / size;
  next: for (const o of shape.orientations) {
    if (o.last && p + o.last.dx + size * o.last.dy !== last) continue;
    for (const c of o.required) {
      const col = x + c.dx, row = y + c.dy;
      const outside = col < 0 || col >= size || row < 0 || row >= size;
      if (c.sym === '#') {
        if (!outside) continue next;
      } else if (outside || board[row * size + col] !== (c.sym === '.' ? 0 : c.sym === 'X' ? side : 3 - side)) continue next;
    }
    return true;
  }
  return false;
}

// Strongest applicable warning takes precedence. Positive matches never
// accumulate. L30Skip is a single pattern id for leave-one-out runs.
const priority = shape => shape.weight < 0 ? 1 - shape.weight : shape.weight;
export function masterShape(board, side, p, size, last, skip = 0) {
  if (board[p] !== 0) return null;
  let best = null;
  for (const shape of SHAPES) {
    if (skip === shape.id) continue;
    if (best && priority(best) >= priority(shape)) continue;
    if (matches(shape, board, side, p, size, last)) best = shape;
  }
  return best;
}
