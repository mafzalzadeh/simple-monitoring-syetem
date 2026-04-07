import urllib.request, json

def q(query):
    url = 'http://localhost:9090/api/v1/query?query=' + urllib.request.quote(query)
    return json.loads(urllib.request.urlopen(url).read())['data']['result']

print('=== NODES (5 expected) ===')
for r in q('service_graph_node'):
    m = r['metric']
    print(f"  {m.get('id','?'):20s}  health={float(r['value'][1]):.2f}  title={m.get('title','?')}")

print('\n=== EDGES (6 expected) ===')
for r in q('service_graph_edge'):
    m = r['metric']
    print(f"  {m.get('source','?'):20s} -> {m.get('target','?')}")

print('\n=== FEATURE CALLS ===')
for r in q('sum by(feature,target,status)(rate(feature_calls_total[1m]))'):
    m = r['metric']
    print(f"  {m.get('feature','?'):8s} -> {m.get('target','?'):10s} [{m.get('status','?'):8s}]  {float(r['value'][1]):.3f} req/s")

