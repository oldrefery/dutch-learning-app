// Both registries carry the Docker Official Image. Keep the manifest digest
// in the reference passed to Docker for both pull and container creation.
export function pullSchemaPostgres(image, run) {
  if (!/^postgres@sha256:[a-f0-9]{64}$/.test(image)) {
    throw new Error('Expected a digest-pinned official PostgreSQL image')
  }
  const failures = []
  for (const prefix of [
    'mirror.gcr.io/library',
    'public.ecr.aws/docker/library',
  ]) {
    const ref = `${prefix}/${image}`
    try {
      run('docker', ['pull', ref])
      console.log('Pulled schema PostgreSQL', ref)
      return ref
    } catch (error) {
      failures.push(error)
      console.warn('Could not pull schema PostgreSQL from', prefix)
    }
  }
  throw new AggregateError(failures, 'Both schema PostgreSQL pulls failed')
}
