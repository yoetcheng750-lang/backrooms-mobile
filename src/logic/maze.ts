export const CELL_SIZE_METERS = 3;

const FLOOR = 1;
const MIN_SIZE = 16;
const MAX_CELL_COUNT = 0x7fff_ffff;

export interface GridPoint {
  x: number;
  y: number;
}

export interface MazeGrid {
  w: number;
  h: number;
  /** 按行存储，0 为墙，1 为可通行格。 */
  cells: Uint8Array;
  spawn: GridPoint;
  exits: GridPoint[];
  warehouseExit?: { gate: GridPoint; control: GridPoint };
}

/** 数字表示正方形，也可分别指定宽高。每个维度至少为 16 格。 */
export type MazeSize = number | { w: number; h: number };
export type MazeStyle = 'lobby' | 'warehouse' | 'service';

interface Band {
  start: number;
  end: number;
}

interface RoomBand extends Band {
  corridorBefore: boolean;
  corridorAfter: boolean;
}

interface AxisLayout {
  rooms: RoomBand[];
  corridors: Band[];
}

interface DoorSide {
  wallAxis: "x" | "y";
  wall: number;
  span: Band;
}

const DIRECTIONS: readonly GridPoint[] = [
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: 0, y: -1 },
];

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;

  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 0x1_0000_0000;
  };
}

function randomInt(random: () => number, min: number, max: number): number {
  return min + Math.floor(random() * (max - min + 1));
}

function layoutAxis(length: number, random: () => number, style: MazeStyle): AxisLayout {
  // n 段房间、n + 1 段走廊、2n 道房间墙，以及两格外墙。
  // 全部分隔都带走廊时，总长范围为 [4 + 12n, 5 + 21n]。
  const minRooms = Math.max(1, Math.ceil((length - 5) / 21));
  const maxRooms = Math.floor((length - 4) / 12);

  // 27 格落在单房与双房的尺寸间隙，用一道共墙连接两段房间布局。
  const sharedWall = minRooms > maxRooms;
  const roomCount = sharedWall ? 2 : style === 'warehouse' ? minRooms : style === 'service' ? maxRooms : randomInt(random, minRooms, maxRooms);
  const corridorCount = roomCount + 1 - Number(sharedWall);
  const wallCount = 2 * roomCount - Number(sharedWall);

  let extra = length - 2 - wallCount - roomCount * 8 - corridorCount * 2;
  let remainingCapacity = roomCount * 8 + corridorCount;

  function takeWidth(min: number, max: number): number {
    const capacity = max - min;
    remainingCapacity -= capacity;
    const added = randomInt(
      random,
      Math.max(0, extra - remainingCapacity),
      Math.min(capacity, extra),
    );
    extra -= added;
    return min + added;
  }

  const rooms: RoomBand[] = [];
  const corridors: Band[] = [];
  let position = 1;

  function addCorridor(): void {
    const end = position + takeWidth(2, 3);
    corridors.push({ start: position, end });
    position = end;
  }

  addCorridor();

  for (let index = 0; index < roomCount; index += 1) {
    const corridorBefore = !sharedWall || index === 0;
    const corridorAfter = !sharedWall || index === roomCount - 1;

    position += 1;
    const end = position + takeWidth(8, 16);
    rooms.push({ start: position, end, corridorBefore, corridorAfter });
    position = end;

    if (corridorAfter) {
      position += 1;
      addCorridor();
    }
  }

  return { rooms, corridors };
}

function center(band: Band): number {
  return band.start + Math.floor((band.end - band.start) / 2);
}

function serviceGrid(w: number, h: number, seed: number): MazeGrid {
  const random = mulberry32(seed);
  const cells = new Uint8Array(w * h);
  const carve = (x: number, y: number) => {
    if (x > 0 && y > 0 && x < w - 1 && y < h - 1) cells[y * w + x] = FLOOR;
  };
  const left = Math.floor(w * .20) + Math.floor(random() * 4);
  const right = Math.floor(w * .78) - Math.floor(random() * 5);
  const rows = [0.18,.39,.61,.80].map(fraction => Math.floor(h * fraction));
  for (const [i, y] of rows.entries()) {
    for (let x = left; x <= right; x += 1) carve(x,y);
    const end = i % 2 === 0 ? right : left;
    const next = rows[i+1];
    if (next) for (let vy=y; vy<=next; vy+=1) carve(end,vy);
    for (let room=0;room<3;room+=1) {
      const x = left + 4 + Math.floor((right - left - 8) * (room+.45)/3 + random() * 2);
      const direction = room % 2 === i % 2 ? -1 : 1;
      for (let depth=1;depth<=4;depth+=1) carve(x,y+direction*depth);
      for (let depth=4;depth<=6;depth+=1) for (let offset=-1;offset<=1;offset+=1) carve(x+offset,y+direction*depth);
    }
  }
  return { w,h,cells,spawn:{ x:left,y:rows[0]! },exits:[{ x:left,y:rows.at(-1)! }] };
}

/** 使用 seed 的低 32 位生成地图。相同 seed 与尺寸得到相同结果。 */
export function generate(seed: number, size: MazeSize, style: MazeStyle = 'lobby', reserveRepairWing = true): MazeGrid {
  const { w, h } = typeof size === "number" ? { w: size, h: size } : size;

  if (!Number.isSafeInteger(seed)) {
    throw new RangeError("seed 必须是安全整数");
  }
  if (
    !Number.isInteger(w) ||
    !Number.isInteger(h) ||
    w < MIN_SIZE ||
    h < MIN_SIZE ||
    w * h > MAX_CELL_COUNT
  ) {
    throw new RangeError("地图宽高必须是至少 16 格的整数，且总格数不能超过 2³¹−1");
  }

  if (style === 'warehouse' && reserveRepairWing && w >= 48 && h >= 48) {
    const inner = generate(seed, { w: w - 7, h }, style, false);
    const cells = new Uint8Array(w*h);
    for (let y=0;y<h;y+=1) cells.set(inner.cells.subarray(y*inner.w,(y+1)*inner.w),y*w);
    const y = Math.floor(h*.65);
    const gate = { x: inner.w-1, y };
    const control = { x: inner.w-2, y:y-1 };
    cells[gate.y*w+gate.x] = FLOOR;
    for (let row=y-2;row<=y+2;row+=1) for (let x=inner.w;x<=w-2;x+=1) cells[row*w+x] = FLOOR;
    return { w,h,cells,spawn:inner.spawn,exits:[{ x:w-2,y }],warehouseExit:{ gate,control } };
  }
  if (style === 'service' && w >= 44 && h >= 52) return serviceGrid(w, h, seed);
  const random = mulberry32(seed);
  const xLayout = layoutAxis(w, random, style);
  const yLayout = layoutAxis(h, random, style);
  const cells = new Uint8Array(w * h);

  function carve(x0: number, y0: number, x1: number, y1: number): void {
    for (let y = y0; y < y1; y += 1) {
      cells.fill(FLOOR, y * w + x0, y * w + x1);
    }
  }

  // 外圈走廊形成闭环，内部的每条走廊两端都接入外圈。
  for (const corridor of xLayout.corridors) {
    carve(corridor.start, 1, corridor.end, h - 1);
  }
  for (const corridor of yLayout.corridors) {
    carve(1, corridor.start, w - 1, corridor.end);
  }

  for (const xRoom of xLayout.rooms) {
    for (const yRoom of yLayout.rooms) {
      carve(xRoom.start, yRoom.start, xRoom.end, yRoom.end);
      if (style === 'warehouse') {
        // Isolated structural pillars keep the open bays traversable in every direction.
        for (let y = yRoom.start + 3; y < yRoom.end - 2; y += 5) {
          for (let x = xRoom.start + 3; x < xRoom.end - 2; x += 5) {
            if (x !== center(xRoom) || y !== center(yRoom)) cells[y * w + x] = 0;
          }
        }
      } else if (style === 'service') {
        // Alternating bulkheads form short bends, leaving routes open along both room edges.
        const alongX = (xRoom.start + yRoom.start + seed) % 2 === 0;
        const [length, span] = alongX ? [xRoom, yRoom] : [yRoom, xRoom];
        for (let a = length.start + 2; a < length.end - 2; a += 3) {
          const offset = ((a - length.start - 2) / 3) % 2 === 0 ? 1 : 3;
          for (let b = span.start + offset; b < span.end - (4 - offset); b += 1) {
            const x = alongX ? a : b;
            const y = alongX ? b : a;
            if (x !== center(xRoom) || y !== center(yRoom)) cells[y * w + x] = 0;
          }
        }
      }

      const sides: DoorSide[] = [];
      if (xRoom.corridorBefore) {
        sides.push({ wallAxis: "x", wall: xRoom.start - 1, span: yRoom });
      }
      if (xRoom.corridorAfter) {
        sides.push({ wallAxis: "x", wall: xRoom.end, span: yRoom });
      }
      if (yRoom.corridorBefore) {
        sides.push({ wallAxis: "y", wall: yRoom.start - 1, span: xRoom });
      }
      if (yRoom.corridorAfter) {
        sides.push({ wallAxis: "y", wall: yRoom.end, span: xRoom });
      }

      // 每间房至少有两面开门通向走廊，房间也可用作穿行路线。
      const doorCount = randomInt(random, 2, sides.length);
      for (let index = 0; index < doorCount; index += 1) {
        const selected = randomInt(random, index, sides.length - 1);
        const side = sides[selected]!;
        sides[selected] = sides[index]!;
        sides[index] = side;

        const width = style === 'service' ? 1 : randomInt(random, 2, 3);
        const start = randomInt(random, side.span.start + 1, side.span.end - width - 1);

        if (side.wallAxis === "x") {
          carve(side.wall, start, side.wall + 1, start + width);
        } else {
          carve(start, side.wall, start + width, side.wall + 1);
        }
      }
    }
  }

  const spawn = { x: center(xLayout.rooms[0]!), y: center(yLayout.rooms[0]!) };
  const exit = { x: w - 2, y: h - 2 };
  return { w, h, cells, spawn, exits: [exit] };
}

export function isWalkable(grid: MazeGrid, x: number, y: number): boolean {
  return (
    Number.isInteger(x) &&
    Number.isInteger(y) &&
    x >= 0 &&
    x < grid.w &&
    y >= 0 &&
    y < grid.h &&
    grid.cells[y * grid.w + x] === FLOOR
  );
}

/** Check each grid cell crossed by a world-space segment, even at shallow corners. */
export function isWalkableSegment(grid: MazeGrid, x0: number, z0: number, x1: number, z1: number): boolean {
  let x = Math.floor(x0 / CELL_SIZE_METERS);
  let y = Math.floor(z0 / CELL_SIZE_METERS);
  const endX = Math.floor(x1 / CELL_SIZE_METERS);
  const endY = Math.floor(z1 / CELL_SIZE_METERS);
  if (!isWalkable(grid, x, y) || !isWalkable(grid, endX, endY)) return false;

  const dx = x1 - x0;
  const dz = z1 - z0;
  const stepX = Math.sign(dx);
  const stepY = Math.sign(dz);
  const strideX = CELL_SIZE_METERS / Math.abs(dx);
  const strideY = CELL_SIZE_METERS / Math.abs(dz);
  let nextX = dx === 0 ? Infinity : ((x + Number(dx > 0)) * CELL_SIZE_METERS - x0) / dx;
  let nextY = dz === 0 ? Infinity : ((y + Number(dz > 0)) * CELL_SIZE_METERS - z0) / dz;

  while (x !== endX || y !== endY) {
    const crossX = x !== endX && (y === endY || nextX <= nextY + 1e-10);
    const crossY = y !== endY && (x === endX || nextY <= nextX + 1e-10);
    if (crossX && crossY && !isWalkable(grid, x + stepX, y) && !isWalkable(grid, x, y + stepY)) return false;
    if (crossX) { x += stepX; nextX += strideX; }
    if (crossY) { y += stepY; nextY += strideY; }
    if (!isWalkable(grid, x, y)) return false;
  }
  return true;
}

/** Start facing down a clear aisle instead of into the nearest wall. */
export function spawnYaw(grid: MazeGrid): number {
  const { x, y } = grid.spawn;
  let longest = -1;
  let yaw = 0;
  for (const { x: dx, y: dy } of DIRECTIONS) {
    let length = 0;
    while (isWalkable(grid, x + dx * (length + 1), y + dy * (length + 1))) length += 1;
    if (length <= longest) continue;
    longest = length;
    yaw = Math.atan2(dy, dx);
  }
  return yaw;
}

/** 返回当前可通行格的四向可通行邻居。 */
export function neighbors(grid: MazeGrid, x: number, y: number): GridPoint[] {
  if (!isWalkable(grid, x, y)) return [];

  const result: GridPoint[] = [];
  for (const direction of DIRECTIONS) {
    const nextX = x + direction.x;
    const nextY = y + direction.y;
    if (isWalkable(grid, nextX, nextY)) result.push({ x: nextX, y: nextY });
  }
  return result;
}

interface SearchNode {
  id: number;
  steps: number;
  priority: number;
}

class MinHeap {
  private readonly nodes: SearchNode[] = [];

  push(node: SearchNode): void {
    const nodes = this.nodes;
    let index = nodes.length;
    nodes.push(node);

    while (index > 0) {
      const parentIndex = (index - 1) >>> 1;
      const parent = nodes[parentIndex]!;
      if (parent.priority <= node.priority) break;
      nodes[index] = parent;
      index = parentIndex;
    }

    nodes[index] = node;
  }

  pop(): SearchNode | undefined {
    const nodes = this.nodes;
    const first = nodes[0];
    const last = nodes.pop();
    if (last === undefined || nodes.length === 0) return first;

    let index = 0;
    while (index * 2 + 1 < nodes.length) {
      const left = index * 2 + 1;
      const right = left + 1;
      const childIndex =
        right < nodes.length && nodes[right]!.priority < nodes[left]!.priority
          ? right
          : left;
      const child = nodes[childIndex]!;
      if (last.priority <= child.priority) break;
      nodes[index] = child;
      index = childIndex;
    }

    nodes[index] = last;
    return first;
  }
}

/** 四向等代价 A*。路径包含起点和终点，不可达时返回空数组。 */
export function findPath(grid: MazeGrid, from: GridPoint, to: GridPoint): GridPoint[] {
  if (!isWalkable(grid, from.x, from.y) || !isWalkable(grid, to.x, to.y)) {
    return [];
  }

  const { w, h } = grid;
  const start = from.y * w + from.x;
  const goal = to.y * w + to.x;
  if (start === goal) return [{ x: from.x, y: from.y }];

  const distance = new Uint32Array(w * h).fill(0xffff_ffff);
  const previous = new Int32Array(w * h);
  const frontier = new MinHeap();

  function heuristic(x: number, y: number): number {
    return Math.abs(x - to.x) + Math.abs(y - to.y);
  }

  distance[start] = 0;
  frontier.push({ id: start, steps: 0, priority: heuristic(from.x, from.y) });

  for (let current = frontier.pop(); current !== undefined; current = frontier.pop()) {
    if (current.steps !== distance[current.id]) continue;

    if (current.id === goal) {
      const path: GridPoint[] = [];
      let id = goal;

      while (id !== start) {
        path.push({ x: id % w, y: Math.floor(id / w) });
        id = previous[id]!;
      }

      path.push({ x: from.x, y: from.y });
      return path.reverse();
    }

    const x = current.id % w;
    const y = Math.floor(current.id / w);

    for (const direction of DIRECTIONS) {
      const nextX = x + direction.x;
      const nextY = y + direction.y;
      if (!isWalkable(grid, nextX, nextY)) continue;

      const id = nextY * w + nextX;
      const steps = current.steps + 1;
      if (steps >= distance[id]!) continue;

      distance[id] = steps;
      previous[id] = current.id;
      frontier.push({ id, steps, priority: steps + heuristic(nextX, nextY) });
    }
  }

  return [];
}
