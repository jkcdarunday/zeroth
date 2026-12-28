#!/usr/bin/env python3
"""The mouse, keyboard and eyes of a person in front of the virtual machine: click X Y | key a-b | shot FILE"""
import json, socket, sys, time
s = socket.socket(socket.AF_UNIX); s.connect('/vm/qmp'); f = s.makefile('rw')
def do(name, **args):
    f.write(json.dumps({'execute': name, 'arguments': args}) + '\n'); f.flush()
    while True:
        r = json.loads(f.readline())
        if 'return' in r: return
        if 'error' in r: raise SystemExit(r['error']['desc'])
f.readline(); do('qmp_capabilities')
what, *rest = sys.argv[1:]
if what == 'click':
    x, y = int(rest[0]) * 32767 // 1600, int(rest[1]) * 32767 // 1000
    # Linux ignores a place that the tablet reported last, even when a program has moved the pointer since.
    for off in (500, 0):
        do('input-send-event', events=[{'type': 'abs', 'data': {'axis': a, 'value': v}} for a, v in (('x', x + off), ('y', y + off))]); time.sleep(.1)
    for down in (True, False):
        time.sleep(.1); do('input-send-event', events=[{'type': 'btn', 'data': {'button': 'left', 'down': down}}])
elif what == 'key':
    do('send-key', keys=[{'type': 'qcode', 'data': k} for k in rest[0].split('-')])
elif what == 'shot':
    do('screendump', filename=rest[0], format='png')
print('done')
