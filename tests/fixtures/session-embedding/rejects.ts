// A transformers.js that leaves a rejection unhandled while it loads.
void Promise.reject(new Error('rejected load'))
