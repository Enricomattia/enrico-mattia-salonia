// Bind each app origin to its own publishing service and database.
const pathosPublicationServices={
  'https://enricomattiasalonia.com':'https://pathos-publishing.mattia-salonia1.workers.dev',
  'https://deploy-preview-52--astonishing-choux-4647df.netlify.app':'https://pathos-publishing-preview.mattia-salonia1.workers.dev'
};
window.PATHOS_PUBLISH_CONFIG={cloudflareOrigin:Object.hasOwn(pathosPublicationServices,location.origin)?pathosPublicationServices[location.origin]:'',netlifyClientId:'05clrzTE4LxYTx35V-v76BT89c7lZ8DgG2P55bJ4twM',redirectUri:'https://enricomattiasalonia.com/pathos-personal/netlify-auth.html'};
