// Attribution follows the member record while the mark itself stays immutable.
export const attributedPosts = `SELECT p.id,p.sequence,p.body,p.member_id AS authorId,m.name AS authorName
  FROM posts p JOIN members m ON m.id=p.member_id`;

export function attributedMark(row) {
  return {...JSON.parse(row.body),sequence:row.sequence,authorId:row.authorId,authorName:row.authorName};
}
