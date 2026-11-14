// Draft products are not written to disk and are left out of every collection,
// so they cannot be viewed or bought by URL. Mirrors projects/projects.11tydata.js.
module.exports = function () {
  return {
    eleventyComputed: {
      permalink(data) {
        if (data.draft) {
          return false;
        }
        return data.permalink;
      },
      eleventyExcludeFromCollections(data) {
        if (data.draft || data.permalink === false) {
          return true;
        }
        return data.eleventyExcludeFromCollections;
      },
    },
  };
};
