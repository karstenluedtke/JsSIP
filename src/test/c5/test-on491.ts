// C5: on491. A re-INVITE answered 491 is sent again after the time RFC 3261
// section 14.1 gives, with a new CSeq on the wire.

import { cseq } from '../include/sipMessage';
import { installWebRTC } from '../include/webrtc';
import {
	CalleePeer,
	CallerPeer,
	finish,
	placeCall,
	receiveCall,
	settle,
} from './include/peers';

import '../include/common';

/**
 * Times the UA sent each INVITE at, relative to the first one, along with
 * their CSeq numbers.
 */
function trackInvites(socket: CalleePeer | CallerPeer): {
	times: number[];
	cseqs: () => number[];
} {
	const times: number[] = [];
	const send = socket.send.bind(socket);

	socket.send = (message: string): boolean => {
		if (message.startsWith('INVITE ')) {
			times.push(Date.now());
		}

		return send(message);
	};

	return {
		times,
		cseqs: () => socket.requests('INVITE').map(invite => cseq(invite).number),
	};
}

function holdAndWait(
	session: Awaited<ReturnType<typeof placeCall>>['session']
): Promise<void> {
	return new Promise((resolve, reject) => {
		if (!session.hold({}, resolve)) {
			reject(new Error('hold() refused'));
		}
	});
}

describe('C5: a re-INVITE answered 491', () => {
	beforeEach(() => {
		installWebRTC();
	});

	test('the caller, owning the Call-ID, retries after 2.1 to 4 s', async () => {
		const socket = new CalleePeer();
		const { ua, session } = await placeCall(socket);

		socket.reinviteReplies = [[{ code: 491 }]];

		const invites = trackInvites(socket);

		await holdAndWait(session);

		const waited = invites.times[1]! - invites.times[0]!;
		const [initial, first, second] = invites.cseqs();

		await finish(ua, session);

		expect(invites.times).toHaveLength(2);
		expect(waited).toBeGreaterThanOrEqual(2100);
		expect(waited).toBeLessThan(4100);
		expect(first).toBeGreaterThan(initial!);
		expect(second).toBe(first! + 1);
	}, 10000);

	test('the callee retries within 2 s, with a new CSeq', async () => {
		const socket = new CallerPeer();
		const { ua, session } = await receiveCall(socket);

		session.answer({ mediaConstraints: { audio: true, video: false } });

		await settle();

		socket.reinviteReplies = [[{ code: 491 }]];

		const invites = trackInvites(socket);

		await holdAndWait(session);

		const waited = invites.times[1]! - invites.times[0]!;
		const [first, second] = invites.cseqs();

		await finish(ua, session);

		expect(invites.times).toHaveLength(2);
		expect(waited).toBeLessThan(2100);
		expect(second).toBe(first! + 1);
	}, 10000);
});
