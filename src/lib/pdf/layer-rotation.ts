/**
 * pdf.js lays a rotated page's text layer out unrotated and leaves turning it to its viewer CSS
 * (`[data-main-rotation]` rules in pdf_viewer.css, with a top-left transform origin). We don't ship
 * that stylesheet, so this returns the same transform for an inline style.
 */
export function layerRotation(rotation: number): string {
  switch (((rotation % 360) + 360) % 360) {
    case 90:
      return "rotate(90deg) translateY(-100%)";
    case 180:
      return "rotate(180deg) translate(-100%, -100%)";
    case 270:
      return "rotate(270deg) translateX(-100%)";
    default:
      return "";
  }
}
