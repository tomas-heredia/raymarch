// ============================================================================
// Núcleo compartido de la interfaz del editor (`App` en los app-*.js): el estado.
//
// La interfaz está repartida en varios módulos (app-*.js + app.js). Todos comparten:
//   - App.state: el estado de la interfaz. `scene` se reemplaza entera (presets, deshacer, abrir
//     proyecto), así que siempre se lee App.state.scene en el momento, nunca se guarda una copia.
//     app.js la expone con getters/setters sobre sus propias variables (bindState).
//   - Las funciones: cada módulo exporta las suyas y los demás las importan. Los import entre
//     estos módulos son circulares (el inspector recompila, recompilar redibuja el inspector):
//     funciona porque solo se llaman después de cargar todo, cuando main.js llama a init()
//     (app.js no arranca nada al cargarse).
// ============================================================================

const App = {
  state: {},

  // Expone variables de quien las tiene como propiedades de App.state: { nombre: [get, set] }
  bindState(accessors) {
    for (const [name, [get, set]] of Object.entries(accessors)) {
      Object.defineProperty(App.state, name, { get, set, enumerable: true });
    }
  },
};

export default App;
