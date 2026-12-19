// One Chromium clock for the ten endpoints. Keep ephemeral motion separate
// from the simultaneous durable WebSocket workload in capacity.py.
async rooms => {
  const links = [], open = new Set(), times = [], sent = [], received = [];
  let failed = false, frame = 0, raf;
  const stats = {requests:0, targets:0, offers:0, answers:0, leaves:0, httpErrors:0};
  for (const [room, {board, actors, tokens}] of rooms.entries()) {
    for (let side = 0; side < 2; side++) {
      const id = room * 2 + side;
      received[id] = 0;
      const exchange = async body => {
        stats.requests++;
        if (body.kind === 'offer') stats.offers++;
        if (body.kind === 'answer') stats.answers++;
        if (body.leave) stats.leaves++;
        const response = await fetch('/api/v1/boards/' + board + '/pair', {
          method: 'POST',
          headers: {'Content-Type':'application/json', Authorization:'Bearer ' + tokens[side]},
          body: JSON.stringify(body)
        });
        if (!response.ok) {
          stats.httpErrors++;
          throw Error('Signaling failed: ' + response.status);
        }
        const result = await response.json();
        if (result.target) stats.targets++;
        return result;
      };
      links.push(window.startBoardPair(actors[side], actors[1-side], exchange, point => {
        const peer = id ^ 1;
        if (point.y !== peer || point.stroke !== peer + 1 || point.mode !== 1 ||
            !point.points.every(([, y]) => y === peer) || !sent[point.x]) {
          failed = true;
          return;
        }
        times.push(performance.now() - sent[point.x]);
        received[id]++;
      }, online => online ? open.add(id) : open.delete(id), []));
    }
  }
  const deadline = performance.now() + 24000;
  while (open.size !== links.length) {
    if (performance.now() > deadline) throw Error('Direct channels open: ' + open.size + '/' + links.length + ' ' + JSON.stringify(stats));
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  function draw() {
    sent[++frame] = performance.now();
    links.forEach((link, id) => {
      if (!link.send({x: frame, y: id, mode: 1, stroke: id+1})) failed = true;
    });
    raf = requestAnimationFrame(draw);
  }
  draw();
  window.finishPreview = () => {
    cancelAnimationFrame(raf);
    const connected = open.size;
    links.forEach(link => link.stop());
    if (failed || connected !== links.length || received.some(count => count < 2))
      throw Error('Motion missing, disconnected or crossed between rooms');
    return {times, received, frames: frame, stats};
  };
}
