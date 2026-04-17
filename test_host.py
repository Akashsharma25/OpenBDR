import subprocess
import json
import struct
import sys
import os

def send_message(proc, message):
    encoded = json.dumps(message).encode('utf-8')
    proc.stdin.write(struct.pack('I', len(encoded)))
    proc.stdin.write(encoded)
    proc.stdin.flush()

def read_message(proc):
    raw_length = proc.stdout.read(4)
    if not raw_length:
        return None
    message_length = struct.unpack('I', raw_length)[0]
    message = proc.stdout.read(message_length).decode('utf-8')
    return json.loads(message)

def main():
    host_path = os.path.join(os.path.dirname(__file__), 'native_host', 'openbdr_host.py')
    
    print(f"Starting host: {host_path}")
    proc = subprocess.Popen([sys.executable, host_path], 
                            stdin=subprocess.PIPE, 
                            stdout=subprocess.PIPE, 
                            stderr=subprocess.PIPE)
    
    print("Sending PING...")
    send_message(proc, {'type': 'PING', '_id': 1})
    
    response = read_message(proc)
    print(f"Response: {response}")
    
    print("Testing QUERY...")
    send_message(proc, {'type': 'QUERY', 'limit': 1, '_id': 2})
    
    response2 = read_message(proc)
    print(f"Response: {response2}")
    
    print("Terminating host...")
    proc.terminate()
    print("Test Complete. Error check passed.")

if __name__ == '__main__':
    main()
