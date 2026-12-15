// C5: onAnswerCreated. 'peerconnection:offercreated' and
// 'peerconnection:answercreated' report a local description before it is set,
// and the application may change it.

import { once } from 'events';
import { body } from '../include/sipMessage';
import { installWebRTC } from '../include/webrtc';
import {
	CalleePeer,
	CallerPeer,
	finish,
	PEER_URI,
	receiveCall,
	startedUA,
} from './include/peers';

import '../include/common';

const MARK = 'a=x-c5-mark:1\r\n';

describe('C5: the local description before it is set', () => {
	beforeEach(() => {
		installWebRTC();
	});

	test("'peerconnection:offercreated' for the offer of an outgoing call", async () => {
		const socket = new CalleePeer();
		const ua = await startedUA(socket);

		const session = ua.call(PEER_URI, {
			mediaConstraints: { audio: true, video: false },
		});

		const types: string[] = [];

		session.on('peerconnection:offercreated', event => {
			types.push(event.type);
			event.desc.sdp += MARK;
		});

		await once(session, 'confirmed');
		await finish(ua, session);

		expect(types).toEqual(['offer']);
		expect(body(socket.invite)).toContain(MARK);
	});

	test("'peerconnection:answercreated' for the answer to an incoming call", async () => {
		const socket = new CallerPeer();
		const { ua, session } = await receiveCall(socket);

		const types: string[] = [];

		session.on('peerconnection:answercreated', event => {
			types.push(event.type);
			event.desc.sdp += MARK;
		});

		session.answer({ mediaConstraints: { audio: true, video: false } });

		await once(session, 'confirmed');

		const ok = socket.responses('INVITE').at(-1)!;

		await finish(ua, session);

		expect(types).toEqual(['answer']);
		expect(body(ok)).toContain(MARK);
	});
});
