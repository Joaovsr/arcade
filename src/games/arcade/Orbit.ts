const SHIP_Y = 441;
const SHIP_SPEED = 340;
const SHIELD_Y = 363;
const SHOT_SPEED = 540;
const CYAN = '#53edff';
const PINK = '#ff71b5';

function formation() {
  return Array.from({ length: 18 }, (_, i) => i);
}

function shields() {
  return [66, 180, 294].flatMap((x) => [-32, -16, 0, 16, 32].map((offset) => x + offset));
}

function bound(x: number) {
  return Math.max(16, Math.min(344, x));
}

export class Orbit {
  readonly id = 'invaders';
  readonly won = false;
  level = 1;
  score = 0;
  secondary = 3;
  shields = shields();
  x = 180;
  private drones = formation();
  private pulses: { x: number; y: number; vx: number; vy: number }[] = [];
  private time = 0;
  private cooldown = 0;
  private incoming = 0.85;
  private immuneUntil = 0;

  get ended() {
    return this.secondary === 0;
  }

  get turn() {
    return Math.floor(this.time / 0.7);
  }

  private drone(id: number, ahead = 0) {
    const row = Math.floor(id / 6);
    const phase = (this.time + ahead) * Math.min(2.5, 1 + this.level * 0.12) + row * 0.8;
    return {
      x: 55 + (id % 6) * 50 + 31 * Math.sin(phase),
      y: 68 + row * 61 + 20 * Math.cos(phase + id * 0.55),
    };
  }

  update(dt: number, axis: number, target: number | null, fire: boolean) {
    // Keep each pulse step shorter than the thinnest collision zone.
    while (dt > 0 && !this.ended) {
      const step = Math.min(1 / 90, dt);
      this.advance(step, axis, target, fire);
      dt -= step;
    }
  }

  private advance(dt: number, axis: number, target: number | null, fire: boolean) {
    this.time += dt;
    const step = SHIP_SPEED * dt;
    const dx = target === null ? axis * step : target - this.x;
    this.x = bound(this.x + Math.max(-step, Math.min(step, dx)));
    this.cooldown -= dt;
    if (fire && this.cooldown <= 0) {
      this.pulses.push({ x: this.x, y: SHIP_Y - 14, vx: 0, vy: -SHOT_SPEED });
      this.cooldown = 0.17;
    }
    this.incoming -= dt;
    if (this.incoming <= 0) {
      const id = this.drones[Math.floor(this.time * 17) % this.drones.length]!;
      const { x, y } = this.drone(id);
      const vy = Math.min(320, 144 + this.level * 15);
      this.pulses.push({ x, y, vx: (this.x - x) * vy / (SHIP_Y - y), vy });
      this.incoming = Math.max(0.32, 0.93 - this.level * 0.07);
    }
    for (let i = this.pulses.length - 1; i >= 0; i--) {
      const p = this.pulses[i]!;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.vy < 0) {
        const hit = this.drones.findIndex((id) => {
          const { x, y } = this.drone(id);
          return Math.abs(x - p.x) + Math.abs(y - p.y) < 16;
        });
        if (hit < 0 && p.y > 0) continue;
        if (hit >= 0) {
          this.drones.splice(hit, 1);
          this.score += 100 * this.level;
        }
      } else if (p.y >= SHIELD_Y && p.y - p.vy * dt < SHIELD_Y) {
        const hit = this.shields.findIndex((x) => Math.abs(x - p.x) < 8);
        if (hit < 0) continue;
        this.shields.splice(hit, 1);
      } else if (Math.abs(p.y - SHIP_Y) < 10 && Math.abs(p.x - this.x) < 15) {
        if (this.time >= this.immuneUntil) {
          this.secondary--;
          this.immuneUntil = this.time + 1.2;
        }
      } else if (p.y < 480) continue;
      this.pulses.splice(i, 1);
    }
    if (!this.drones.length && !this.ended) {
      this.level++;
      this.drones = formation();
      this.shields = shields();
      this.pulses = [];
      this.incoming = 0.85;
    }
  }

  choices() {
    if (this.ended) return [];
    const options = [];
    for (let column = 0; column < 6; column++) {
      const id = this.drones.findLast((drone) => drone % 6 === column);
      if (id === undefined) continue;
      const { x, y } = this.drone(id);
      const delay = Math.max(this.cooldown, Math.abs(x - this.x) / SHIP_SPEED);
      const target = this.drone(id, delay + (SHIP_Y - 14 - y) / SHOT_SPEED).x;
      options.push({ label: `Coluna ${column + 1}`, target, merit: 100 - delay * 75 });
    }
    for (const offset of [-56, 56]) {
      options.push({ label: offset < 0 ? 'Esquerda' : 'Direita', target: bound(this.x + offset), merit: 0 });
    }
    return options.map(({ target, label, merit }) => {
      const danger = this.pulses.some((p) => {
        if (p.vy < 0) return false;
        const time = (SHIP_Y - p.y) / p.vy;
        const reach = Math.min(Math.abs(target - this.x), SHIP_SPEED * time);
        const ship = this.x + Math.sign(target - this.x) * reach;
        return time >= 0 && time < 0.8 && Math.abs(p.x + p.vx * time - ship) < 24;
      });
      const description = `X ${Math.round(target)}, ${danger ? 'risco de impacto' : 'rota livre'}`;
      return { target, label, description, merit: danger ? merit - 180 : merit };
    });
  }

  draw(ctx: CanvasRenderingContext2D) {
    const sky = ctx.createRadialGradient(180, 90, 0, 180, 120, 360);
    sky.addColorStop(0, '#301b49');
    sky.addColorStop(0.62, '#0b1228');
    sky.addColorStop(1, '#07121c');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 360, 480);
    for (let i = 0; i < 105; i++) {
      const size = i % 4 === 0 ? 1.6 : 1;
      ctx.fillStyle = size > 1 ? '#d2ddffad' : '#d2ddff63';
      ctx.fillRect((i * 137) % 360, (i * i * 73 + this.time * size * 9) % 480, size, size);
    }
    ctx.strokeStyle = '#9fd6ff16';
    for (const radius of [140, 195, 250]) {
      ctx.beginPath();
      ctx.ellipse(180, 130, radius, radius * 0.7, -0.45, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.lineWidth = 2;
    ctx.shadowBlur = 9;
    for (const id of this.drones) {
      const { x, y } = this.drone(id);
      const color = id < 6 ? '#bb91ff' : id < 12 ? PINK : '#ff926f';
      ctx.shadowColor = ctx.strokeStyle = color;
      ctx.fillStyle = '#231532';
      ctx.beginPath();
      ctx.moveTo(x, y - 13);
      ctx.lineTo(x + 15, y);
      ctx.lineTo(x, y + 13);
      ctx.lineTo(x - 15, y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.fillRect(x - 6, y - 2, 12, 4);
      ctx.fillStyle = 'white';
      ctx.fillRect(x - 2, y - 4, 4, 8);
    }
    ctx.shadowColor = CYAN;
    for (const x of this.shields) {
      ctx.fillStyle = '#39cef583';
      ctx.fillRect(x - 7, SHIELD_Y - 4, 14, 10);
      ctx.fillStyle = CYAN;
      ctx.fillRect(x - 7, SHIELD_Y - 4, 14, 3);
    }
    for (const p of this.pulses) {
      ctx.shadowColor = ctx.strokeStyle = p.vy < 0 ? CYAN : PINK;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - p.vx * 0.04, p.y - p.vy * 0.04);
      ctx.stroke();
      ctx.fillStyle = 'white';
      ctx.fillRect(p.x - 1.5, p.y - 2, 3, 4);
    }
    ctx.translate(this.x, SHIP_Y);
    ctx.shadowColor = ctx.fillStyle = CYAN;
    ctx.fillRect(-2, 8, 4, 10 + 3 * Math.sin(this.time * 36));
    ctx.beginPath();
    ctx.moveTo(0, -17);
    ctx.lineTo(16, 11);
    ctx.lineTo(0, 5);
    ctx.lineTo(-16, 11);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillRect(-2, -9, 4, 15);
    if (this.time < this.immuneUntil) {
      ctx.strokeStyle = '#affbff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 24, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
}
