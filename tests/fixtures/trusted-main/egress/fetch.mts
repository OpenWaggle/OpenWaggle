// A fetch to api.github.com.

export async function activate() {
  await fetch('https://api.github.com')
}
