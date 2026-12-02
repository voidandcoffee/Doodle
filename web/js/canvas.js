/**
 * Responsive HTML5 sketchbook drawing canvas with mouse, touch & stylus support
 * and real-time stroke synchronization.
 */

export const CANVAS_BG = "#FFFDF8";

export const BRUSH_COLORS = [
  { name: "Ink Charcoal", hex: "#3E3546" },
  { name: "Warm Cocoa", hex: "#7A5848" },
  { name: "Soft Coral", hex: "#E57A8D" },
  { name: "Powder Pink", hex: "#F2A8BD" },
  { name: "Peach", hex: "#F3A373" },
  { name: "Butter Gold", hex: "#E8BA46" },
  { name: "Sage Green", hex: "#74A872" },
  { name: "Mint", hex: "#85C7B3" },
  { name: "Sky Blue", hex: "#7BAEE0" },
  { name: "Periwinkle", hex: "#8F92D6" },
  { name: "Soft Lavender", hex: "#B296E0" },
  { name: "Plum", hex: "#8E5D84" },
  { name: "Sand", hex: "#D6BFA4" },
  { name: "Ivory White", hex: "#FFFDF8" },
];

export const BRUSH_SIZES = [3, 6, 11, 18, 28];

export class DoodleCanvas {
  constructor(canvasEl, onEmitDrawEvent, onStateChange) {
    this.canvas = canvasEl;
    this.ctx = canvasEl.getContext("2d");
    this.onEmitDrawEvent = onEmitDrawEvent;
    this.onStateChange = onStateChange;

    this.canDraw = false;
    this.tool = "pen"; // "pen" | "eraser"
    this.color = BRUSH_COLORS[0].hex;
    this.size = 6;

    this.strokes = [];
    this.activeStroke = null;
    this.pendingPoints = [];
    this.flushTimer = null;
    this.isPointerDown = false;
    this.activePointerId = null;

    this._bindEvents();
    this.resize();
  }

  setDrawable(canDraw) {
    this.canDraw = Boolean(canDraw);
    this.canvas.style.cursor = this.canDraw ? "crosshair" : "default";
    if (!this.canDraw && this.isPointerDown) {
      this._finishStroke();
    }
  }

  setTool(tool) {
    this.tool = tool === "eraser" ? "eraser" : "pen";
  }

  setColor(hex) {
    this.color = hex;
    this.tool = "pen";
  }

  setSize(size) {
    this.size = Number(size) || 6;
  }

  setStrokes(strokes) {
    this.strokes = Array.isArray(strokes) ? strokes.map((s) => ({ ...s, points: [...(s.points || [])] })) : [];
    this.redrawAll();
  }

  applyRemoteEvent(msg) {
    if (msg.action === "stroke_start" && msg.stroke) {
      this.strokes.push({ ...msg.stroke, points: [...(msg.stroke.points || [])] });
      this.redrawAll();
    } else if (msg.action === "stroke_points" && msg.stroke_id && Array.isArray(msg.points)) {
      for (let i = this.strokes.length - 1; i >= 0; i--) {
        if (this.strokes[i].id === msg.stroke_id) {
          this.strokes[i].points.push(...msg.points);
          break;
        }
      }
      this.redrawAll();
    } else if (msg.action === "replace_strokes") {
      this.setStrokes(msg.strokes || []);
      if (this.onStateChange) {
        this.onStateChange({ canUndo: Boolean(msg.can_undo), canRedo: Boolean(msg.can_redo) });
      }
    }
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(rect.width * dpr);
    const h = Math.round(rect.height * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.redrawAll();
  }

  redrawAll() {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    if (!w || !h) return;

    ctx.fillStyle = CANVAS_BG;
    ctx.fillRect(0, 0, w, h);

    for (const stroke of this.strokes) {
      this._drawStroke(stroke, w, h);
    }
  }

  _drawStroke(stroke, w, h) {
    const pts = stroke.points || [];
    if (!pts.length) return;
    const ctx = this.ctx;
    const scale = w / 800; // normalize brush thickness across screen sizes
    const lineWidth = Math.max(1.5, (stroke.size || 6) * scale * (stroke.tool === "eraser" ? 1.5 : 1));

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = stroke.tool === "eraser" ? CANVAS_BG : (stroke.color || "#3E3546");
    ctx.fillStyle = ctx.strokeStyle;
    ctx.lineWidth = lineWidth;

    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0][0] * w, pts[0][1] * h, lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    ctx.beginPath();
    ctx.moveTo(pts[0][0] * w, pts[0][1] * h);
    for (let i = 1; i < pts.length - 1; i++) {
      const xc = ((pts[i][0] + pts[i + 1][0]) * 0.5) * w;
      const yc = ((pts[i][1] + pts[i + 1][1]) * 0.5) * h;
      ctx.quadraticCurveTo(pts[i][0] * w, pts[i][1] * h, xc, yc);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last[0] * w, last[1] * h);
    ctx.stroke();
    ctx.restore();
  }

  _normPoint(e) {
    const rect = this.canvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return [Number(x.toFixed(4)), Number(y.toFixed(4))];
  }

  _bindEvents() {
    this._onPointerDown = (e) => {
      if (!this.canDraw || (e.button !== undefined && e.button !== 0 && e.pointerType === "mouse")) return;
      e.preventDefault();
      this.isPointerDown = true;
      this.activePointerId = e.pointerId;
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch (_) {}

      const pt = this._normPoint(e);
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const stroke = {
        id,
        color: this.color,
        size: this.size,
        tool: this.tool,
        points: [pt],
      };
      this.activeStroke = stroke;
      this.strokes.push(stroke);
      this.pendingPoints = [];
      this.redrawAll();

      this.onEmitDrawEvent({
        type: "draw_event",
        action: "stroke_start",
        stroke_id: id,
        color: stroke.color,
        size: stroke.size,
        tool: stroke.tool,
        point: pt,
      });
      if (this.onStateChange) {
        this.onStateChange({ canUndo: this.strokes.length > 0, canRedo: false });
      }
    };

    this._onPointerMove = (e) => {
      if (!this.canDraw || !this.isPointerDown || e.pointerId !== this.activePointerId || !this.activeStroke) return;
      e.preventDefault();
      const pt = this._normPoint(e);
      const pts = this.activeStroke.points;
      const last = pts[pts.length - 1];
      if (last && Math.hypot(pt[0] - last[0], pt[1] - last[1]) < 0.0025) return;

      pts.push(pt);
      this.pendingPoints.push(pt);
      this.redrawAll();

      if (!this.flushTimer) {
        this.flushTimer = setTimeout(() => this._flushPoints(), 25);
      }
    };

    this._onPointerUp = (e) => {
      if (e.pointerId !== this.activePointerId) return;
      this._finishStroke();
    };

    this.canvas.addEventListener("pointerdown", this._onPointerDown);
    this.canvas.addEventListener("pointermove", this._onPointerMove);
    this.canvas.addEventListener("pointerup", this._onPointerUp);
    this.canvas.addEventListener("pointercancel", this._onPointerUp);

    this._resizeObserver = new ResizeObserver(() => this.resize());
    this._resizeObserver.observe(this.canvas);
  }

  _flushPoints() {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (!this.activeStroke || !this.pendingPoints.length) return;
    const pts = this.pendingPoints.splice(0, this.pendingPoints.length);
    this.onEmitDrawEvent({
      type: "draw_event",
      action: "stroke_points",
      stroke_id: this.activeStroke.id,
      points: pts,
    });
  }

  _finishStroke() {
    this._flushPoints();
    this.isPointerDown = false;
    this.activePointerId = null;
    this.activeStroke = null;
  }

  undo() {
    if (!this.canDraw) return;
    this.onEmitDrawEvent({ type: "draw_event", action: "undo" });
  }

  redo() {
    if (!this.canDraw) return;
    this.onEmitDrawEvent({ type: "draw_event", action: "redo" });
  }

  clear() {
    if (!this.canDraw) return;
    this.onEmitDrawEvent({ type: "draw_event", action: "clear" });
  }

  destroy() {
    this._finishStroke();
    this.canvas.removeEventListener("pointerdown", this._onPointerDown);
    this.canvas.removeEventListener("pointermove", this._onPointerMove);
    this.canvas.removeEventListener("pointerup", this._onPointerUp);
    this.canvas.removeEventListener("pointercancel", this._onPointerUp);
    if (this._resizeObserver) this._resizeObserver.disconnect();
  }
}
