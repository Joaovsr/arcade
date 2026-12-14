import { traceRoundedRect } from '../../renderer/Tetromino';

const HALF = 36;
const RADIUS = 6;
const TOP = 42;
const BOTTOM = 480 - TOP;
const PLAYER_SPEED = 480;
const GOLD = '#fbbf54';
const CYAN = '#38e5fa';
const VIOLET = '#bc92ff';

function limit(value: number, max: number) {
  return Math.min(max, Math.max(-max, value));
}

function paddle(x: number) {
  return Math.max(HALF, Math.min(x, 360 - HALF));
}

function speed(level: number) {
  return Math.min(570, 300 + level * 28);
}

function reflect(x: number) {
  const span = 360 - RADIUS * 2;
  const phase = Math.abs((x - RADIUS) % (span * 2));
  return RADIUS + Math.min(phase, span * 2 - phase);
}

export class Rally {
  readonly id = 'pong';
  score = 0;
  secondary = 0;
  level = 0;
  turn = 1;
  x = 180;
  private cpu = 180;
  private bx = this.x;
  private by = BOTTOM;
  private vx = 0;
  private vy = 0;
  private time = 0;
  private bonus = false;

  get won() { return this.score >= 9; }
  get ended() { return this.won || this.secondary >= 9; }
  get docked() { return this.vy === 0 && !this.ended; }

  private gate(time: number) {
    return 180 + 114 * Math.sin(1.6 * time);
  }

  private serveVelocity(spin: number) {
    return spin * 160 + (this.turn % 2 ? 100 : -100);
  }

  update(dt: number, axis: number, target: number | null, fire: boolean) {
    while (dt > 0 && !this.ended) {
      const step = Math.min(dt, 1 / 120);
      this.step(step, axis, target, fire);
      fire = false;
      dt -= step;
    }
  }

  private step(dt: number, axis: number, target: number | null, fire: boolean) {
    this.time += dt;
    const oldX = this.x;
    const travel = PLAYER_SPEED * dt;
    this.x = paddle(this.x + (target === null ? axis * travel : limit(target - this.x, travel)));
    const spin = (this.x - oldX) / travel;

    if (this.docked) {
      this.bx = this.x;
      if (!fire) return;
      this.vy = -speed(0);
      this.vx = this.serveVelocity(spin);
    }

    const up = this.vy < 0;
    const cpuSpeed = 165 + limit((this.score - this.secondary) * 12, 55);
    this.cpu = paddle(this.cpu + limit((up ? this.bx : 180) - this.cpu, cpuSpeed * dt));
    const bx = this.bx + this.vx * dt;
    if (bx < RADIUS || bx > 360 - RADIUS) this.vx *= -1;
    this.bx = reflect(bx);
    const previous = this.by;
    this.by += this.vy * dt;
    if ((previous < 240) !== (this.by < 240)) {
      this.bonus = Math.abs(this.bx - this.gate(this.time)) <= 34;
    }
    if (up ? this.by > TOP : this.by < BOTTOM) return;

    const offset = this.bx - (up ? this.cpu : this.x);
    if (Math.abs(offset) > HALF + RADIUS) {
      const points = this.bonus ? 2 : 1;
      if (up) this.score = Math.min(9, this.score + points);
      else this.secondary = Math.min(9, this.secondary + points);
      this.vy = 0;
      this.bonus = false;
      this.by = BOTTOM;
      this.bx = this.x;
      if (!this.ended) {
        this.level = 0;
        this.turn++;
      }
      return;
    }

    this.level++;
    this.by = up ? TOP : BOTTOM;
    this.vy = (up ? 1 : -1) * speed(this.level);
    const effect = up ? Math.sin(this.time * 3) * 0.53 : spin * 0.4;
    this.vx = Math.abs(this.vy) * limit(offset / HALF + effect, 1.1);
    this.bonus = false;
    if (up) this.turn++;
  }

  choices() {
    if (this.ended || this.vy < 0) return [];
    const t = this.docked ? 0 : (BOTTOM - this.by) / this.vy;
    const land = this.docked ? this.x : reflect(this.bx + this.vx * t);
    const outgoing = speed(this.docked ? 0 : this.level + 1);
    const gate = this.gate(this.time + t + (BOTTOM - 240) / outgoing);
    const offsets = this.docked ? [0, -28, 28] : [0, -28, 28, -15, 15];
    return offsets.flatMap((shift) => {
      if (shift && (land + shift < HALF || land + shift > 360 - HALF)) return [];
      const target = paddle(land + shift);
      const angle = this.docked
        ? this.serveVelocity(Math.sign(shift)) / outgoing
        : (land - target) / HALF;
      const double = Math.abs(reflect(land + angle * (BOTTOM - 240)) - gate) <= 34;
      const aim = reflect(land + angle * (BOTTOM - TOP));
      const reachable = this.docked || Math.abs(target - this.x) <= PLAYER_SPEED * t;
      const merit = Math.abs(180 - aim) + (double ? 90 : 0) - (reachable ? 0 : 400);
      const label = this.docked ? 'Saque' : 'Devolução';
      const description = `Mira em x=${Math.round(aim)} de 360. ${double ? 'Bônus ×2.' : 'Um ponto.'}${reachable ? '' : ' Difícil de alcançar.'}`;
      return [{ target, label: `${label} em ${Math.round(target)}`, description, merit }];
    });
  }

  draw(ctx: CanvasRenderingContext2D) {
    const bg = ctx.createLinearGradient(0, 0, 0, 480);
    bg.addColorStop(0, '#201939');
    bg.addColorStop(0.5, '#0b1020');
    bg.addColorStop(1, '#0c2636');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 360, 480);
    ctx.strokeStyle = '#99b7ec1a';
    ctx.strokeRect(12, 12, 336, 456);
    ctx.beginPath();
    ctx.arc(180, 240, 62, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([6, 7]);
    ctx.strokeStyle = '#bed6ff55';
    ctx.beginPath();
    ctx.moveTo(12, 240);
    ctx.lineTo(348, 240);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 56px "Space Grotesk", sans-serif';

    const side = (x: number, y: number, score: number, color: string) => {
      ctx.fillStyle = color + '66';
      ctx.fillText(String(score), 180, y < 240 ? 128 : 352);
      ctx.shadowColor = color;
      ctx.shadowBlur = 14;
      ctx.fillStyle = color;
      traceRoundedRect(ctx, x - HALF, y - 5, HALF * 2, 10, 5);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#ffffff99';
      ctx.fillRect(x - HALF + 5, y - 3, HALF * 2 - 10, 2);
    };
    side(this.cpu, TOP - 11, this.secondary, VIOLET);
    side(this.x, BOTTOM + 11, this.score, CYAN);

    const gate = this.gate(this.time);
    traceRoundedRect(ctx, gate - 34, 229, 68, 22, 11);
    ctx.fillStyle = this.bonus ? GOLD : '#39291c';
    ctx.fill();
    ctx.strokeStyle = GOLD;
    ctx.stroke();
    ctx.font = '700 14px "Space Grotesk", sans-serif';
    ctx.fillStyle = this.bonus ? '#231505' : GOLD;
    ctx.fillText('×2', gate, 241);
    ctx.shadowColor = this.bonus ? GOLD : CYAN;
    ctx.shadowBlur = 14;
    ctx.fillStyle = this.bonus ? GOLD : '#ffffff';
    ctx.beginPath();
    ctx.arc(this.bx, this.by, RADIUS, 0, Math.PI * 2);
    ctx.fill();
  }
}
