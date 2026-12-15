// C5: diagnosticsInBYE. When the peer connection refuses a session
// description, the error goes to the peer: in an x-diagnostics parameter of
// the Reason of the BYE, or in a 'Warning: 399' of the 488.

import { once } from 'events';
import { header, headers, status } from '../include/sipMessage';
import { installWebRTC } from '../include/webrtc';
import {
	CalleePeer,
	CallerPeer,
	finish,
	PEER_URI,
	receiveCall,
	settle,
	startedUA,
} from './include/peers';

import '../include/common';

describe('C5: diagnostics for a refused session description', () => {
	test('an answer that cannot be set ends the call with them in the BYE', async () => {
		installWebRTC(['setRemoteDescription']);

		const socket = new CalleePeer();
		const ua = await startedUA(socket);

		const session = ua.call(PEER_URI, {
			mediaConstraints: { audio: true, video: false },
		});

		// Whether it counts as failed or ended, a BYE goes out.
		await Promise.race([once(session, 'failed'), once(session, 'ended')]);
		await settle();
		await finish(ua);

		const bye = socket.requests('BYE')[0]!;

		expect(header(bye, 'Reason')).toBe(
			'SIP ;cause=488; text="Not Acceptable Here"; x-diagnostics="Error: setRemoteDescription failed"'
		);
	});

	test('an offer that cannot be set is turned down with them in a Warning', async () => {
		installWebRTC(['setRemoteDescription']);

		const socket = new CallerPeer();
		const { ua, session } = await receiveCall(socket);

		session.answer({ mediaConstraints: { audio: true, video: false } });

		await settle();
		await finish(ua);

		const refused = socket.responses('INVITE').find(r => status(r) === 488)!;

		expect(headers(refused, 'Warning')).toEqual([
			'399 webrtc.local "Error: setRemoteDescription failed"',
		]);
	});
});
