// ============================================================================
// Visor: cámara (órbita, paneo, rueda) y arrastre del gizmo sobre el canvas.
// Parte de la interfaz (ver app-core.js).
// ============================================================================

import App from './app-core.js';
import Renderer from './renderer.js';
import { renderLeftPanel } from './app-panels.js';
import { getSelectedNode, recompileSceneShader } from './app.js';
import { renderInspector } from './app-inspector.js';

  const S = App.state;

  let cameraIdleTimer = null;

  // Viewport camera interaction state (el centro de la órbita está en S.orbitTarget)
  let isCameraDragging = false;
  let cameraDragMode = 'orbit'; // 'orbit' | 'pan'
  let lastMouse = { x: 0, y: 0 };

  // Gizmo dragging state
  let gizmoDragAxis = null;
  let gizmoDragStartMouse = { x: 0, y: 0 };
  let gizmoDragStartNodeState = null;

  // La cámara se movió (órbita, paneo, rueda): el shader del editor la lee de uniforms, así que no se
  // recompila en cada evento. Mientras dura el movimiento se dibuja a menos resolución si va lento; al
  // quedarse quieta 250 ms se actualiza el código del panel (cámara como literales) y vuelve la resolución.
  export function cameraMoved() {
    if (S.leftTab === 'globals') renderLeftPanel();
    if (S.manualEditMode) return; // en edición manual la cámara está escrita en el código del usuario
    Renderer.setInteractive(true);
    clearTimeout(cameraIdleTimer);
    cameraIdleTimer = setTimeout(() => {
      Renderer.setInteractive(false);
      recompileSceneShader();
    }, 250);
  }

  export function setupViewportInteractions(canvas) {
    canvas.addEventListener('contextmenu', e => e.preventDefault());

    canvas.addEventListener('mousedown', (e) => {
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;

      // 1. Check if clicking on a 3D Gizmo Axis
      const hitAxis = Renderer.hitTestGizmo(mx, my);
      const selNode = getSelectedNode();
      if (e.button === 0 && hitAxis && selNode) {
        gizmoDragAxis = hitAxis;
        Renderer.setActiveDragAxis(hitAxis);
        gizmoDragStartMouse = { x: mx, y: my };
        gizmoDragStartNodeState = JSON.parse(JSON.stringify({
          position: selNode.position,
          rot: selNode.rot,
          scale: selNode.scale
        }));
        return;
      }

      // 2. Otherwise start Camera Orbit (Left button) or Pan (Right/Middle or Shift+Left)
      isCameraDragging = true;
      cameraDragMode = (e.button === 2 || e.button === 1 || e.shiftKey) ? 'pan' : 'orbit';
      lastMouse = { x: e.clientX, y: e.clientY };
    });

    window.addEventListener('mousemove', (e) => {
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;

      // Gizmo dragging
      if (gizmoDragAxis) {
        const selNode = getSelectedNode();
        if (!selNode || !gizmoDragStartNodeState) return;

        const handles = Renderer.getScreenHandles();
        const h = handles[gizmoDragAxis];
        const dx = mx - gizmoDragStartMouse.x;
        const dy = my - gizmoDragStartMouse.y;

        let delta = (dx - dy) * 0.02;
        if (h && h.dir2D && gizmoDragAxis !== 'center') {
          const len = Math.hypot(h.dir2D.x, h.dir2D.y);
          if (len > 2) {
            const ux = h.dir2D.x / len;
            const uy = h.dir2D.y / len;
            delta = (dx * ux + dy * uy) * 0.025;
          }
        }

        const mode = Renderer.getGizmoMode();
        if (mode === 'translate') {
          if (gizmoDragAxis === 'center') {
            selNode.position.x = Number((gizmoDragStartNodeState.position.x + dx * 0.02).toFixed(2));
            selNode.position.y = Number((gizmoDragStartNodeState.position.y - dy * 0.02).toFixed(2));
          } else {
            selNode.position[gizmoDragAxis] = Number((gizmoDragStartNodeState.position[gizmoDragAxis] + delta).toFixed(2));
          }
        } else if (mode === 'rotate') {
          const ax = gizmoDragAxis === 'center' ? 'y' : gizmoDragAxis;
          selNode.rot[ax] = Number((gizmoDragStartNodeState.rot[ax] + delta * 0.8).toFixed(2));
        } else if (mode === 'scale') {
          selNode.scale = Number(Math.max(0.05, gizmoDragStartNodeState.scale + delta * 0.5).toFixed(2));
        }

        renderInspector();
        recompileSceneShader();
        return;
      }

      // Camera Orbit / Pan dragging
      if (isCameraDragging) {
        const dx = e.clientX - lastMouse.x;
        const dy = e.clientY - lastMouse.y;
        lastMouse = { x: e.clientX, y: e.clientY };

        const cam = S.scene.globals.camera;
        if (cameraDragMode === 'orbit') {
          const dist = Math.hypot(
            cam.pos.x - S.orbitTarget.x,
            cam.pos.y - S.orbitTarget.y,
            cam.pos.z - S.orbitTarget.z
          ) || 10.0;

          cam.yaw = Number(((Number(cam.yaw) || 0) - dx * 0.007).toFixed(4));
          cam.pitch = Number(Math.max(-1.45, Math.min(1.45, (Number(cam.pitch) || 0) + dy * 0.007)).toFixed(4));

          // Compute forward vector from yaw/pitch matching main(void)
          // In main(void), dir=(0,0,1) rotated by pitch (yz) then yaw (xz):
          // After pitch on yz: y = -sin(pitch), z = cos(pitch)
          // After yaw on xz: x = -z*sin(yaw), z = z*cos(yaw)
          const fx = -Math.cos(cam.pitch) * Math.sin(cam.yaw);
          const fy = -Math.sin(cam.pitch);
          const fz = Math.cos(cam.pitch) * Math.cos(cam.yaw);

          cam.pos.x = Number((S.orbitTarget.x - fx * dist).toFixed(3));
          cam.pos.y = Number((S.orbitTarget.y - fy * dist).toFixed(3));
          cam.pos.z = Number((S.orbitTarget.z - fz * dist).toFixed(3));
        } else {
          // Pan camera & S.orbitTarget
          const panSpeed = 0.015;
          const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw);
          const shiftX = -dx * panSpeed * cy;
          const shiftZ = -dx * panSpeed * sy;
          const shiftY = dy * panSpeed;

          cam.pos.x = Number((cam.pos.x + shiftX).toFixed(3));
          cam.pos.y = Number((cam.pos.y + shiftY).toFixed(3));
          cam.pos.z = Number((cam.pos.z + shiftZ).toFixed(3));
          S.orbitTarget.x += shiftX;
          S.orbitTarget.y += shiftY;
          S.orbitTarget.z += shiftZ;
        }

        cameraMoved();
        return;
      }

      // Hover detection on gizmo
      if ( mx >= 0 && my >= 0 && mx <= rect.width && my <= rect.height ) {
        const hit = Renderer.hitTestGizmo(mx, my);
        Renderer.setHoveredAxis(hit);
        canvas.style.cursor = hit ? 'pointer' : 'grab';
      }
    });

    window.addEventListener('mouseup', () => {
      if (gizmoDragAxis) {
        gizmoDragAxis = null;
        Renderer.setActiveDragAxis(null);
      }
      isCameraDragging = false;
    });

    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const cam = S.scene.globals.camera;
      const fx = -Math.cos(cam.pitch) * Math.sin(cam.yaw);
      const fy = -Math.sin(cam.pitch);
      const fz = Math.cos(cam.pitch) * Math.cos(cam.yaw);
      const step = -e.deltaY * 0.008;

      cam.pos.x = Number((cam.pos.x + fx * step).toFixed(3));
      cam.pos.y = Number((cam.pos.y + fy * step).toFixed(3));
      cam.pos.z = Number((cam.pos.z + fz * step).toFixed(3));

      cameraMoved();
    }, { passive: false });
  }

