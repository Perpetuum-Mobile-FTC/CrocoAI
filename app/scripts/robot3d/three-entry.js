// Entry for the vendored three.js bundle (public/vendor/three/three-bundle.min.js), built by vendor-three.sh.
// Only what public/js/pages/tehnic-robot.js uses, so esbuild can drop the rest.
export {
  Scene, PerspectiveCamera, WebGLRenderer, Color, HemisphereLight, DirectionalLight, AmbientLight,
  MeshStandardMaterial, LineBasicMaterial, LineSegments, EdgesGeometry, BoxGeometry, Box3, Vector3, Vector2,
  Raycaster, Group, Mesh, SRGBColorSpace, DoubleSide,
} from "three";
export { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
export { OrbitControls } from "three/addons/controls/OrbitControls.js";
