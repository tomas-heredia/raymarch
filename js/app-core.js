// ============================================================================
// Núcleo compartido de la interfaz del editor: window.SDFAppCore (`App` en los demás archivos).
//
// La interfaz está repartida en varios archivos (app-*.js + app.js). Todos comparten:
//   - App.state: el estado de la interfaz. `scene` se reemplaza entera (presets, deshacer, abrir
//     proyecto), así que siempre se lee App.state.scene en el momento, nunca se guarda una copia.
//     app.js la expone con getters/setters sobre sus propias variables (bindState).
//   - Las funciones de cada archivo, registradas en App con App.register({...}). Se llaman siempre
//     como App.nombre(...) en el momento de usarlas: así el orden de carga no importa y las llamadas
//     en círculo (el inspector recompila, recompilar redibuja el inspector) funcionan.
//
// Se carga antes que los app-*.js, y app.js al final (su init arranca todo en DOMContentLoaded).
// ============================================================================
  const App = {
    state: {},

    // Registra funciones; un nombre repetido es un error de programación
    register(fns) {
      for (const [name, fn] of Object.entries(fns)) {
        if (name in App) throw new Error(`[SDFAppCore] '${name}' ya está registrado`);
        App[name] = fn;
      }
    },

    // Expone variables de quien las tiene como propiedades de App.state: { nombre: [get, set] }
    bindState(accessors) {
      for (const [name, [get, set]] of Object.entries(accessors)) {
        Object.defineProperty(App.state, name, { get, set, enumerable: true });
      }
    },
  };
  // También en window.SDFAppCore mientras haya scripts clásicos que lo lean
  window.SDFAppCore = App;
  export default App;
