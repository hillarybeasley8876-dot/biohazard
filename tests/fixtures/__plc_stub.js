export function PointerLockControls() { return new Proxy({}, { get(_, p) { if (p === 'lock' || p === 'dispose' || p === 'addEventListener' || p === 'isLocked' || p === 'getObject') return () => {}; if (p === 'domElement') return { addEventListener: () => {}, requestPointerLock: () => {} }; return undefined; }, set: () => true }); }
export default PointerLockControls;
