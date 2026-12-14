#!/usr/bin/env python3
"""Stand-in for Rynamic's app bridge, to test WhaRa's side without Rynamic.

Listens on ~/Library/Application Support/Rynamic/bridge.sock (protocol v1,
see docs/RYNAMIC_HANDOFF_PROMPT.md), prints what WhaRa sends and can send
actions back. By default message text is NOT printed (only type, id, sizes);
pass --show-text to see it.

Examples:
  python3 scripts/rynamic-mock.py                       # just listen
  python3 scripts/rynamic-mock.py --on-notify open      # open each notification
  python3 scripts/rynamic-mock.py --action dismiss:tag:x --action bogus:tag:x
  python3 scripts/rynamic-mock.py --duration 20 --log /tmp/mock.jsonl

Refuses to start while another process (e.g. real Rynamic) serves the socket.
"""
import argparse
import json
import os
import socket
import sys
import threading
import time

SOCKET = os.path.expanduser("~/Library/Application Support/Rynamic/bridge.sock")


def summary(msg, show_text):
    kind = msg.get("type")
    if show_text or kind in ("hello", "result", "unread", "retract"):
        return msg
    out = {"type": kind, "id": msg.get("id")}
    for field in ("title", "subtitle", "body", "caller"):
        if field in msg:
            out[field + "Len"] = len(msg.get(field) or "")
    if "icon" in msg:
        out["iconBytes"] = len(msg["icon"] or "") * 3 // 4
    for field in ("canReply", "date", "state", "kind"):
        if field in msg:
            out[field] = msg[field]
    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--socket", default=SOCKET)
    parser.add_argument("--show-text", action="store_true", help="print notification text")
    parser.add_argument("--on-notify", choices=["open", "dismiss", "reply"],
                        help="answer every notification with this action")
    parser.add_argument("--reply-text", default="(reply from rynamic-mock)")
    parser.add_argument("--action", action="append", default=[],
                        help="ACTION:ID sent once after hello (repeatable)")
    parser.add_argument("--duration", type=float, default=0, help="exit after N seconds (0 = forever)")
    parser.add_argument("--log", help="also append every received message (summarised) as JSON lines")
    args = parser.parse_args()

    os.makedirs(os.path.dirname(args.socket), mode=0o700, exist_ok=True)
    if os.path.exists(args.socket):
        probe = socket.socket(socket.AF_UNIX)
        try:
            probe.connect(args.socket)
            sys.exit("another process is serving the socket (is Rynamic running?)")
        except OSError:
            os.unlink(args.socket)
        finally:
            probe.close()

    server = socket.socket(socket.AF_UNIX)
    server.bind(args.socket)
    os.chmod(args.socket, 0o600)
    server.listen(4)
    print(f"mock listening on {args.socket}", flush=True)
    if args.duration:
        threading.Timer(args.duration, lambda: os._exit(0)).start()

    counter = iter(range(1, 1 << 30))
    log = open(args.log, "a") if args.log else None

    def client(conn):
        send = lambda o: conn.sendall((json.dumps(o) + "\n").encode())
        action = lambda name, nid, **extra: send(
            {"type": "action", "requestId": f"r-{next(counter)}", "action": name, "id": nid, **extra})
        for line in conn.makefile(encoding="utf-8"):
            try:
                msg = json.loads(line)
            except ValueError:
                print("! bad json", flush=True)
                continue
            shown = summary(msg, args.show_text)
            print("<", json.dumps(shown, ensure_ascii=False), flush=True)
            if log:
                log.write(json.dumps(shown) + "\n")
                log.flush()
            if msg.get("type") == "hello":
                for item in args.action:
                    name, _, nid = item.partition(":")
                    time.sleep(0.3)
                    action(name, nid, **({"text": args.reply_text} if name == "reply" else {}))
                    print(">", item, flush=True)
            if msg.get("type") == "notification" and args.on_notify:
                time.sleep(0.5)
                extra = {"text": args.reply_text} if args.on_notify == "reply" else {}
                action(args.on_notify, msg.get("id"), **extra)
                print(">", args.on_notify, msg.get("id"), flush=True)
        print("client disconnected", flush=True)

    try:
        while True:
            conn, _ = server.accept()
            print("client connected", flush=True)
            threading.Thread(target=client, args=(conn,), daemon=True).start()
    finally:
        os.unlink(args.socket)


if __name__ == "__main__":
    main()
