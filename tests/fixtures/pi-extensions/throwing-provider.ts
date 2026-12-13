// A Pi extension whose activation fails. The tests install it under a Pi package's `.js` name, so
// it has no type syntax.
export default function extension() {
  throw new Error('OpenWaggle test extension activation failed')
}
