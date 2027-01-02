// The phone's side of a connection from anywhere, as a program of its own, so that its packets can be lost.
import net from 'node:net'
import DHT from 'hyperdht'
import relay from '../../android/js/relay.mjs'
const { bootstrap, computer, seed } = JSON.parse(process.argv[2]), tell = (x) => process.stdout.write(JSON.stringify(x) + '\n')
const dht = new DHT({ bootstrap }), s = relay({ net, dht, computer: Buffer.from(computer, 'hex'), keyPair: DHT.keyPair(Buffer.from(seed, 'hex')), tell })
s.listen(0, '127.0.0.1', () => tell({ port: s.address().port }))
process.stdin.on('data', () => s.moved())
