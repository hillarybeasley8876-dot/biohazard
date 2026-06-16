const realDoc = (typeof globalThis !== 'undefined' && globalThis.document) ? globalThis.document : null;
function mkStub(opts) {
  const isRenderer = opts && opts.isRenderer;
  if (isRenderer && realDoc) {
    const canvas = realDoc.createElement('canvas');
    // The proxy must be a function so 'new' works on it. Use a function
    // as the target and add a 'construct' trap that returns a real
    // object with the canvas as domElement and stub methods.
    const instance = {
      domElement: canvas,
      setSize: function(){}, setPixelRatio: function(){}, render: function(){},
      dispose: function(){}, setClearColor: function(){}, setRenderTarget: function(){},
      getContext: function() { return null; },
      shadowMap: { enabled: false, type: 0, mapSize: { set: function(){} } },
      toneMapping: undefined, toneMappingExposure: 1, outputColorSpace: 'srgb',
    };
    return new Proxy(function() {}, {
      set: () => true,
      get(_, p) {
        if (p === 'domElement') return canvas;
        if (p === 'setSize' || p === 'setPixelRatio' || p === 'render' || p === 'dispose' || p === 'setClearColor' || p === 'setRenderTarget' || p === 'getContext') return function() {};
        return undefined;
      },
      construct(target, args) { return instance; },
    });
  }
  const handler = {
    get(_, p) {
      if (p === Symbol.toPrimitive) return () => 0;
      if (p === 'position' || p === 'rotation' || p === 'scale' || p === 'repeat' || p === 'offset' || p === 'center' || p === 'mapSize') return new Proxy({ x: 0, y: 0, z: 0, w: 0, h: 0, set: function(){} }, handler);
      if (p === 'getDelta' || p === 'getElapsedTime' || p === 'start' || p === 'stop' || p === 'getElapsed') return function() { return 0.016; };
      if (p === 'shadow' || p === 'shadowMap') return new Proxy({ enabled: false, type: 0, mapSize: new Proxy({ set: function(){} }, handler), bias: 0, radius: 0, camera: new Proxy({}, handler) }, handler);
      if (p === 'domElement') return new Proxy({ id: '', width: 0, height: 0, addEventListener: function(){}, removeEventListener: function(){}, appendChild: function(){}, remove: function(){}, getContext: function() { return null; }, requestPointerLock: function(){}, style: {} }, handler);
      if (p === 'add' || p === 'remove' || p === 'traverse' || p === 'lookAt' || p === 'setSize' || p === 'setPixelRatio' || p === 'render' || p === 'dispose' || p === 'lock' || p === 'unlock' || p === 'getObject' || p === 'isLocked' || p === 'updateProjectionMatrix' || p === 'update' || p === 'clear' || p === 'intersectsBox' || p === 'setFromObject' || p === 'setFromCenterAndSize' || p === 'set' || p === 'expandByObject' || p === 'setFromCamera' || p === 'copy' || p === 'clone' || p === 'attach' || p === 'setFromMatrixPosition' || p === 'setHex' || p === 'setRGB' || p === 'setHSL' || p === 'setScalar' || p === 'copy' || p === 'lerp' || p === 'lerpVectors' || p === 'normalize' || p === 'multiply' || p === 'multiplyScalar' || p === 'multiplyVectors' || p === 'addVectors' || p === 'subVectors' || p === 'sub' || p === 'addScaledVector' || p === 'applyMatrix4' || p === 'invert' || p === 'getInverse' || p === 'transpose' || p === 'determinant' || p === 'setFromMatrix4' || p === 'setFromMatrix3' || p === 'compose' || p === 'decompose' || p === 'setRotationFromMatrix' || p === 'setRotationFromEuler' || p === 'setRotationFromQuaternion' || p === 'setFromAxisAngle' || p === 'setFromUnitVectors' || p === 'angleTo' || p === 'rotateTowards' || p === 'dot' || p === 'cross' || p === 'crossVectors' || p === 'distanceTo' || p === 'distanceToSquared' || p === 'manhattanDistanceTo' || p === 'equals' || p === 'setX' || p === 'setY' || p === 'setZ' || p === 'setComponent' || p === 'getComponent' || p === 'toArray' || p === 'fromArray' || p === 'fromBufferAttribute' || p === 'applyQuaternion' || p === 'project' || p === 'unproject' || p === 'projectOnVector' || p === 'projectOnPlane' || p === 'reflect' || p === 'angleTo' || p === 'applyMatrix3' || p === 'applyMatrix4') return function () { return mkStub(); };
      if (p === 'geometry') return { parameters: { width: 1, height: 1, depth: 1, radius: 0.5 } };
      if (p === 'children' || p === 'attributes' || p === 'listeners' || p === 'userData') return [];
      return undefined;
    },
    set() { return true; },
    construct(target, args) { return new Proxy(function() {}, handler); },
  };
  return new Proxy(function() {}, handler);
}
const Ctor = mkStub();
export const WebGLRenderer = mkStub({ isRenderer: true });
export default Ctor;
export const REVISION = '160-stub';
export const PCFSoftShadowMap = 2;
export const ACESFilmicToneMapping = 1;
export const SRGBColorSpace = 'srgb';
export const DoubleSide = 2;
export const RepeatWrapping = 1;
export const Color = Ctor;
export const FogExp2 = Ctor;
export const Vector3 = Ctor;
export const Vector2 = Ctor;
export const Quaternion = Ctor;
export const Matrix4 = Ctor;
export const Box3 = Ctor;
export const Raycaster = Ctor;
export const CanvasTexture = Ctor;
export const MeshStandardMaterial = Ctor;
export const MeshBasicMaterial = Ctor;
export const BoxGeometry = Ctor;
export const PlaneGeometry = Ctor;
export const CylinderGeometry = Ctor;
export const SphereGeometry = Ctor;
export const Mesh = Ctor;
export const Group = Ctor;
export const Scene = Ctor;
export const PerspectiveCamera = Ctor;
export const HemisphereLight = Ctor;
export const AmbientLight = Ctor;
export const PointLight = Ctor;
export const DirectionalLight = Ctor;
export const Clock = Ctor;
