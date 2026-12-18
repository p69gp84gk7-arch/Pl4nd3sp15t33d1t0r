/**
 * Dessin des vues de la composition : chaque photo est déformée selon sa grille
 * (WebGL, un maillage fin), recadrée, et ses bords sont fondus pour se mêler
 * aux vues voisines. Un seul moteur WebGL sert à toutes les vues.
 */
import { warpPoint } from './warp';
import { pieceGrid, type Piece } from './page';

const VS = `
attribute vec2 a_pos;
attribute vec2 a_uv;
varying vec2 v_uv;
void main() {
  v_uv = a_uv;
  gl_Position = vec4(a_pos.x * 2.0 - 1.0, 1.0 - a_pos.y * 2.0, 0.0, 1.0);
}`;

// Fondu : l'opacité monte doucement depuis chaque bord du recadrage.
const FS = `
precision mediump float;
varying vec2 v_uv;
uniform sampler2D u_tex;
uniform vec4 u_crop;     // haut, droite, bas, gauche
uniform float u_feather; // en fraction de la largeur
uniform float u_aspect;  // hauteur / largeur de la photo
void main() {
  float dx = min(v_uv.x - u_crop.w, 1.0 - u_crop.y - v_uv.x);
  float dy = min(v_uv.y - u_crop.x, 1.0 - u_crop.z - v_uv.y) * u_aspect;
  float d = min(dx, dy);
  if (d < 0.0) discard;
  float a = u_feather > 0.0 ? smoothstep(0.0, u_feather, d) : 1.0;
  vec4 c = texture2D(u_tex, v_uv);
  gl_FragColor = vec4(c.rgb * a, c.a * a);
}`;

const MESH_X = 48;
const MESH_Y = 36;

export type PieceImage = HTMLCanvasElement | ImageBitmap | HTMLImageElement;

export class PieceRenderer {
  readonly canvas = document.createElement('canvas');
  private gl: WebGLRenderingContext;
  private program: WebGLProgram;
  private buf: WebGLBuffer;
  private textures = new Map<string, WebGLTexture>();
  readonly maxSize: number;

  constructor() {
    const gl = this.canvas.getContext('webgl', { preserveDrawingBuffer: true, premultipliedAlpha: true, alpha: true });
    if (!gl) throw new Error('Votre navigateur ne permet pas la déformation (WebGL indisponible).');
    this.gl = gl;
    this.maxSize = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE) as number, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number, 8192);
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(p);
    this.program = p;
    this.buf = gl.createBuffer()!;
  }

  /** Envoie la photo d'une vue à la carte graphique. */
  setImage(id: string, image: PieceImage): void {
    const gl = this.gl;
    this.drop(id);
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image as TexImageSource);
    this.textures.set(id, tex);
  }

  drop(id: string): void {
    const t = this.textures.get(id);
    if (t) this.gl.deleteTexture(t);
    this.textures.delete(id);
  }

  /**
   * Dessine une vue déformée dans une nouvelle image de `width` × `height` pixels
   * (fond transparent). Renvoie null si la photo n'est pas encore chargée.
   */
  render(piece: Piece, width: number, height: number): HTMLCanvasElement | null {
    const tex = this.textures.get(piece.id);
    if (!tex) return null;
    const gl = this.gl;
    width = Math.max(1, Math.min(this.maxSize, Math.round(width)));
    height = Math.max(1, Math.min(this.maxSize, Math.round(height)));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    // Maillage : chaque petit carré de la photo est déplacé selon la grille.
    const grid = pieceGrid(piece);
    const pos: number[][] = [];
    for (let j = 0; j <= MESH_Y; j++)
      for (let i = 0; i <= MESH_X; i++) {
        const u = i / MESH_X;
        const v = j / MESH_Y;
        pos.push([...warpPoint(grid, u, v), u, v]);
      }
    const data: number[] = [];
    const vtx = (i: number, j: number) => data.push(...pos[j * (MESH_X + 1) + i]);
    for (let j = 0; j < MESH_Y; j++)
      for (let i = 0; i < MESH_X; i++) {
        vtx(i, j), vtx(i + 1, j), vtx(i, j + 1);
        vtx(i + 1, j), vtx(i + 1, j + 1), vtx(i, j + 1);
      }
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW);
    const aPos = gl.getAttribLocation(this.program, 'a_pos');
    const aUv = gl.getAttribLocation(this.program, 'a_uv');
    gl.enableVertexAttribArray(aPos);
    gl.enableVertexAttribArray(aUv);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 16, 0);
    gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 16, 8);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(gl.getUniformLocation(this.program, 'u_tex'), 0);
    gl.uniform4f(gl.getUniformLocation(this.program, 'u_crop'), ...piece.crop);
    gl.uniform1f(gl.getUniformLocation(this.program, 'u_feather'), piece.feather);
    gl.uniform1f(gl.getUniformLocation(this.program, 'u_aspect'), piece.aspect);
    gl.drawArrays(gl.TRIANGLES, 0, data.length / 4);

    // On recopie le résultat : le moteur resservira pour la vue suivante.
    const out = document.createElement('canvas');
    out.width = width;
    out.height = height;
    out.getContext('2d')!.drawImage(this.canvas, 0, 0);
    return out;
  }

  dispose(): void {
    for (const id of [...this.textures.keys()]) this.drop(id);
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
